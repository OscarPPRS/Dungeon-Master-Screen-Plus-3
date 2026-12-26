import { PartyActions } from "../world-clock/PartyActions.js";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ROUTES, discoveries, type Campaign, type SyncFields } from "@dmsp/shared";
import { api } from "../../core/api.js";
import { t } from "../../core/i18n.js";
import { activeRecord, useSavedCampaign } from "../../table-mode/campaign-data.js";
import type { CampaignSyncState, SessionData } from "../../sync/index.js";
import { freshRecord } from "../map/requests.js";
import { BodyEditor } from "../world/BodyEditor.js";
import { MutationError, RequestStatus, useMutation } from "../world/controls.js";
import { campaignKey, remove, save, sortedByName, useRequest } from "../world/requests.js";
import { SessionDiscoveries, SessionLog, TableSession } from "./TableSession.js";
import { Badge, Button, Chip, EmptyState, Icon, Mark, PageHeader, useConfirm, useToast } from "../../core/ui/index.js";
import { steps, type Step } from "./steps.js";
import { LootForm, LootList } from "./LootForm.js";
import { CastEditor, CombatLinksEditor } from "./SessionCast.js";
import "../world/world.css";
import "./sessions.css";

const SessionClosure = lazy(() => import("./SessionClosure.js"));
export type Outcome = { summary: string; xp: number; xpNote: string; treasure: string; consequences: string };

export type SessionSummary = SyncFields & { campaignId: string; name: string; status: "draft" | "ready" | "played" };
export type Session = SessionSummary & Omit<SessionData, "status"> & { outcome?: Outcome };

export function sessionQuery(campaignId: string, sessionId: string) {
  return new URLSearchParams({ campaign: campaignId, session: sessionId });
}

function SessionsPage({ table }: { table: boolean }) {
  const [query] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const campaignId = query.get("campaign") ?? localStorage.getItem(campaignKey);
  const saved = useSavedCampaign(table ? campaignId : null);
  const cachedCampaign = campaignId ? activeRecord(saved, "campaigns", campaignId) as Campaign | undefined : undefined;
  const online = useRequest<Campaign[]>(ROUTES.campaigns, 0, true);
  const result = online?.data ? online : cachedCampaign ? { data: [cachedCampaign], error: undefined } : online;
  const campaigns = sortedByName(result?.data ?? []);
  const selected = campaigns.find(campaign => campaign.id === campaignId);
  return <section className={"world-feature sessions" + (table ? " is-table" : "")}>
    <PageHeader title={t("nav.sessions")} actions={selected && !creating ? <>
      <Link className="ui-button ui-secondary" to={(table ? "/table/journal?" : "/manage/journal?") + new URLSearchParams({ campaign: selected.id })}>
        {t("journal.title")}
      </Link>
      {!table && <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>{t("session.create")}</Button>}
    </> : undefined} />
    <RequestStatus result={result} empty={!campaigns.length} />
    {selected && <CampaignSessions key={selected.id} campaignId={selected.id} table={table}
      saved={cachedCampaign ? saved : undefined} creating={creating} closeCreate={() => setCreating(false)} />}
  </section>;
}

function CampaignSessions({ campaignId, table, saved, creating, closeCreate }: {
  campaignId: string; table: boolean; saved?: CampaignSyncState; creating: boolean; closeCreate: () => void;
}) {
  const [query, setQuery] = useSearchParams();
  const [revision, setRevision] = useState(0);
  const [name, setName] = useState("");
  const creation = useMutation();
  const mounted = useMounted();
  const path = ROUTES.sessions.replace(":campaignId", campaignId);
  const online = useRequest<SessionSummary[]>(path, revision, true, 0, true);
  const result = online?.data || !saved ? online : {
    error: undefined,
    data: Object.values(saved.records)
      .filter(item => item.table === "sessions" && item.record.deletedAt === null)
      .map(item => item.record as unknown as Session),
  };
  const sessions = [...(result?.data ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  const explicitId = query.get("session");
  const tableDefault = sessions.find(row => row.status === "ready") ?? sessions.find(row => row.status === "draft") ?? sessions[0];
  const currentId = explicitId ?? (table ? tableDefault?.id : undefined);

  useEffect(() => {
    if (currentId && sessions.some(row => row.id === currentId && row.status !== "played")) {
      localStorage.setItem("dmsp.activeSession." + campaignId, currentId);
    }
  }, [campaignId, currentId, result?.data]);

  function refresh() {
    setRevision(value => value + 1);
  }

  return <>
    <RequestStatus result={result} />
    {result?.data && <>
      {!sessions.length && <EmptyState icon="sessions" title={t("sessions.empty")} />}
      {!table && !currentId && !creating && sessions.length > 0 && <ul className="ui-rows" aria-label={t("nav.sessions")}>
        {sessions.map(row => <li key={row.id}><Link to={"/manage/sessions?" + sessionQuery(campaignId, row.id)}>
          <Mark icon="sessions" />
          <span>{row.name}</span>
          <span className="session-row-status">{t(`sessions.${row.status}`)}</span>
          <Icon name="chevron-right" />
        </Link></li>)}
      </ul>}
      {sessions.length > 0 && currentId && !creating && <label className="world-field">
        <span className={table ? "sr-only" : undefined}>{t("sessions.pickSession")}</span>
        <select value={sessions.some(row => row.id === currentId) ? currentId : ""} onChange={event => {
          const id = event.target.value;
          setQuery(id ? sessionQuery(campaignId, id) : { campaign: campaignId });
        }}>
          <option value="" disabled={table}>{t("sessions.selectSession")}</option>
          {sessions.map(row => <option key={row.id} value={row.id}>{row.name} ({t(`sessions.${row.status}`).toLowerCase()})</option>)}
        </select>
      </label>}
      {!table && (creating || (!currentId && !sessions.length)) && <form className="world-row" onSubmit={event => {
        event.preventDefault();
        if (!name.trim()) return;
        void creation.run(async () => {
          const saved = await save<Session>(path, { id: freshRecord().id, name });
          if (!mounted.current) return;
          setName("");
          closeCreate();
          refresh();
          setQuery(sessionQuery(campaignId, saved.id));
        });
      }}>
        <label className="world-field">{t("sessions.name")}
          <input required maxLength={120} value={name} disabled={creation.busy} onChange={event => setName(event.target.value)} />
        </label>
        <Button type="submit" variant="primary" disabled={creation.busy}>{t("sessions.create")}</Button>
        {sessions.length > 0 && <Button onClick={closeCreate}>{t("ui.confirm.cancel")}</Button>}
      </form>}
      <MutationError error={creation.error} />
    </>}
    {currentId && !creating && (!table || !online?.data || sessions.some(session => session.id === currentId)) &&
      <SessionDetail key={currentId} path={path + "/" + encodeURIComponent(currentId)} table={table}
      cached={activeRecord(saved, "sessions", currentId) as Session | undefined}
      onSave={refresh} onRemove={() => { refresh(); setQuery({ campaign: campaignId }); }} />}
  </>;
}

function SessionDetail({ path, table, cached, onSave, onRemove }: {
  path: string; table: boolean; cached?: Session | undefined; onSave: () => void; onRemove: () => void;
}) {
  const [revision, setRevision] = useState(0);
  const mounted = useMounted();
  const result = useRequest<Session>(path, revision, false, 0, table);
  const session = result?.data ?? cached;
  if (!session) return <RequestStatus result={result} />;
  return table
    ? <TableSession session={session} reload={() => { setRevision(value => value + 1); onSave(); }} />
    : <SessionEditor key={revision} session={session} path={path} onSave={onSave} onRemove={() => {
      if (mounted.current) onRemove();
      else onSave();
    }}
      reload={() => setRevision(value => value + 1)} />;
}

type PrepView = "all" | "steps";
const PREP_VIEW_KEY = "dmsp.sessionPrepView";
const stepAnchor = (key: Step) => "session-prep-" + key;

function readPrepView(): PrepView {
  try { return localStorage.getItem(PREP_VIEW_KEY) === "steps" ? "steps" : "all"; } catch { return "all"; }
}

function SessionEditor({ session, path, onSave, onRemove, reload }: {
  session: Session; path: string; onSave: () => void; onRemove: () => void; reload: () => void;
}) {
  const [draft, setDraft] = useState(session);
  const [step, setStep] = useState<Step>(steps[0]);
  const [view, setView] = useState<PrepView>(readPrepView);

  function changeView(next: PrepView) {
    setView(next);
    try { localStorage.setItem(PREP_VIEW_KEY, next); } catch { /* storage unavailable: keep in memory */ }
  }

  function jumpTo(key: Step) {
    const section = document.getElementById(stepAnchor(key));
    section?.scrollIntoView({ behavior: "smooth", block: "start" });
    section?.querySelector("textarea")?.focus({ preventScroll: true });
  }
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [journalRevision, setJournalRevision] = useState(0);
  const toast = useToast();
  const [confirmDialog, confirm] = useConfirm();
  const mutation = useMutation();
  const tooLong = steps.some(key => draft.prep[key].length > 20000);
  const navigate = useNavigate();
  // "New combat": open the tracker once the session (with the new link) is saved.
  const [openAfterSave, setOpenAfterSave] = useState<string>();
  useEffect(() => {
    if (openAfterSave && !dirty && !mutation.busy && !mutation.error) navigate(openAfterSave);
  }, [openAfterSave, dirty, mutation.busy, mutation.error]);

  function edit(changes: Partial<Session>) {
    setDraft(current => ({ ...current, ...changes }));
    setSaved(false);
    setDirty(true);
  }

  function saveDraft(explicit = false) {
    if (tooLong || !draft.name.trim() || mutation.busy) return;
    if (!dirty) {
      if (explicit) {
        setSaved(true);
        toast.success(t("sessions.saved"));
      }
      return;
    }
    void mutation.run(async () => {
      const updated = await save<Session>(path, draft, true);
      setDraft(updated);
      setSaved(true);
      setDirty(false);
      if (explicit) toast.success(t("sessions.saved"));
      onSave();
    });
  }

  useEffect(() => {
    if (!dirty || mutation.busy || mutation.error) return;
    const timer = window.setTimeout(() => saveDraft(false), 1800);
    return () => window.clearTimeout(timer);
  }, [draft, dirty, mutation.busy, mutation.error]);

  const saveStatus = <span className="session-save-status" role="status" aria-live="polite">
    {mutation.busy ? <span className="world-muted">{t("sessions.autosave.saving")}</span>
      : dirty ? <Badge tone="warning" icon="edit">{t("sessions.autosave.unsaved")}</Badge>
      : saved ? <span className="world-muted">{t("sessions.saved")}</span>
      : null}
  </span>;
  const allClues = discoveries(draft.prep.discoveries);
  const revealedClues = allClues.filter(item => draft.revealed?.some(entry => entry.id === item.id)).length;

  useEffect(() => {
    if (dirty || mutation.busy) return;
    const controller = new AbortController();
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void api<Session>(path, { signal: controller.signal }).then(updated => {
        if (!controller.signal.aborted) setDraft(current => updated.version > current.version ? updated : current);
      }).catch(() => {});
    };
    refresh();
    const interval = window.setInterval(refresh, 5000);
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
    };
  }, [path, dirty, mutation.busy, journalRevision]);

  const refreshJournal = () => setJournalRevision(value => value + 1);

  function changed(updated: Session) {
    setDraft(current => updated.version > current.version ? updated : current);
    onSave();
  }

  return <div className="world-stack">
    {draft.status !== "played" && <form className="world-stack" onSubmit={event => { event.preventDefault(); saveDraft(true); }}>
      {confirmDialog}
      <fieldset className="world-stack" disabled={mutation.busy}>
        <div className="session-prep-bar">
          <label className="world-field">{t("sessions.name")}
            <input required maxLength={120} value={draft.name} onChange={event => edit({ name: event.target.value })} />
          </label>
          <label className="world-field">{t("sessions.status")}
            <select value={draft.status} onChange={event => edit({ status: event.target.value === "ready" ? "ready" : "draft" })}>
              <option value="draft">{t("sessions.draft")}</option>
              <option value="ready">{t("sessions.ready")}</option>
            </select>
          </label>
          <div className="ui-segmented" role="group" aria-label={t("sessions.prepView")}>
            <Button variant="ghost" aria-pressed={view === "all"} onClick={() => changeView("all")}>{t("sessions.viewAll")}</Button>
            <Button variant="ghost" aria-pressed={view === "steps"} onClick={() => changeView("steps")}>{t("sessions.viewSteps")}</Button>
          </div>
          {saveStatus}
        </div>
        {view === "all" ? <div className="session-prep-all">
          <nav className="session-steps is-row" aria-label={t("sessions.step")}>
            {steps.map(key => <Chip key={key} icon={draft.prep[key].trim() ? "success" : "info"}
              onClick={() => jumpTo(key)}>{t(`sessions.${key}`)}</Chip>)}
          </nav>
          <div className="session-prep-grid">
            {steps.map(key => <div key={key} id={stepAnchor(key)} className="session-prep-step">
              <BodyEditor autoGrow rows={12} campaignId={draft.campaignId} body={draft.prep[key]} label={t(`sessions.${key}`)}
                onChange={body => edit({ prep: { ...draft.prep, [key]: body } })} />
            </div>)}
          </div>
        </div> : <div className="session-editor-columns">
          <nav className="session-steps" aria-label={t("sessions.step")}>
            {steps.map(key => <Chip key={key} icon={draft.prep[key].trim() ? "success" : "info"} selected={step === key}
              onClick={() => setStep(key)}>{t(`sessions.${key}`)}</Chip>)}
          </nav>
          <BodyEditor key={step} autoGrow rows={12} campaignId={draft.campaignId} body={draft.prep[step]} label={t(`sessions.${step}`)}
            onChange={body => edit({ prep: { ...draft.prep, [step]: body } })} />
        </div>}
        <div className="session-links">
          <CastEditor campaignId={draft.campaignId} cast={draft.cast ?? []} prep={draft.prep}
            onChange={cast => edit({ cast })} />
          <CombatLinksEditor campaignId={draft.campaignId} combats={draft.combats ?? []}
            onChange={combats => edit({ combats })} onPrepare={setOpenAfterSave} />
        </div>
        {tooLong && <p role="alert">{t("sessions.tooLong")}</p>}
        <div className="session-editor-actions">
          <Button type="submit" variant="primary" disabled={tooLong}>{t("sessions.save")}</Button>
          <Link className="ui-button ui-ghost" to={"/table/notes?" + sessionQuery(draft.campaignId, draft.id)}>{t("sessions.openTable")}</Link>
          <Button className="world-delete" variant="ghost" icon="delete" onClick={async () => {
            if (!await confirm({ title: t("sessions.confirmRemove"), tone: "danger" })) return;
            void mutation.run(async () => { await remove<Session>(path, draft.version); onRemove(); });
          }}>{t("sessions.remove")}</Button>
        </div>
      </fieldset>
      <MutationError error={mutation.error} reload={() => {
        void confirm({ title: t("sessions.confirmReload") }).then(ok => { if (ok) reload(); });
      }} />
    </form>}
    <section className="world-panel world-stack">
      <div className="world-heading">
        <h3>{t("session.log")}</h3>
        <Button disabled={dirty || mutation.busy} onClick={refreshJournal}>{t("sessions.refreshJournal")}</Button>
      </div>
      <SessionLog session={draft} />
      <h3 className="session-step-heading">
        <span>{t("sessions.discoveries")}</span>
        {allClues.length > 0 && <span className="world-muted">
          {t("session.clueProgress").replace("{revealed}", String(revealedClues)).replace("{total}", String(allClues.length))}
        </span>}
      </h3>
      <SessionDiscoveries session={draft} />
    </section>
    <section className="world-panel world-stack">
      <h3>{t("loot.title")}</h3>
      <LootList entries={draft.loot ?? []} campaignId={draft.campaignId} onRemove={draft.status === "played" ? undefined
        : id => edit({ loot: (draft.loot ?? []).filter(entry => entry.id !== id) })} />
      {draft.status !== "played" && <LootForm campaignId={draft.campaignId}
        onAdd={entry => edit({ loot: [...draft.loot ?? [], entry] })} />}
    </section>
    {draft.status !== "played" && <PartyActions campaignId={draft.campaignId} sessionId={draft.id}
      disabled={dirty || mutation.busy} changed={refreshJournal} />}
    <Suspense fallback={null}><SessionClosure session={draft} path={path}
      disabled={dirty || mutation.busy} changed={changed} reload={reload} /></Suspense>
  </div>;
}

export function ManageSessions() { return <SessionsPage table={false} />; }
export function TableSessions() { return <SessionsPage table />; }

function useMounted() {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  return mounted;
}
