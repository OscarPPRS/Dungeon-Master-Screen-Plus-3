import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ROUTES, type Campaign, type SyncFields } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { activeRecord, useSavedCampaign } from "../../table-mode/campaign-data.js";
import type { CampaignSyncState } from "../../sync/index.js";
import { freshRecord } from "../map/requests.js";
import { BodyEditor } from "../world/BodyEditor.js";
import { MutationError, RequestStatus, useMutation } from "../world/controls.js";
import { campaignKey, remove, save, sortedByName, useRequest } from "../world/requests.js";
import { steps, type Step } from "./steps.js";
import "../world/world.css";
import "./sessions.css";

const MarkdownPreview = lazy(() => import("../world/MarkdownPreview.js"));

type SessionSummary = SyncFields & { campaignId: string; name: string; status: "draft" | "ready" };
type Session = SessionSummary & { prep: Record<Step, string> };

function sessionQuery(campaignId: string, sessionId: string) {
  return new URLSearchParams({ campaign: campaignId, session: sessionId });
}

function SessionsPage({ table }: { table: boolean }) {
  const [query, setQuery] = useSearchParams();
  const campaignId = query.get("campaign") ?? localStorage.getItem(campaignKey);
  const saved = useSavedCampaign(table ? campaignId : null);
  const cachedCampaign = campaignId ? activeRecord(saved, "campaigns", campaignId) as Campaign | undefined : undefined;
  const online = useRequest<Campaign[]>(ROUTES.campaigns, 0, true);
  const result = online?.data ? online : cachedCampaign ? { data: [cachedCampaign], error: undefined } : online;
  const campaigns = sortedByName(result?.data ?? []);
  const selected = campaigns.find(campaign => campaign.id === campaignId);
  return <section className="world-feature sessions">
    <h1>{t("nav.sessions")}</h1>
    <RequestStatus result={result} empty={!campaigns.length} />
    {campaigns.length > 0 && <label className="world-field">{t("sessions.campaign")}
      <select value={selected?.id ?? ""} onChange={event => {
        const id = event.target.value;
        if (id) localStorage.setItem(campaignKey, id);
        else localStorage.removeItem(campaignKey);
        setQuery(id ? { campaign: id } : {});
      }}>
        <option value="">{t("sessions.pickCampaign")}</option>
        {campaigns.map(campaign => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
      </select>
    </label>}
    {selected && <CampaignSessions key={selected.id} campaignId={selected.id} table={table}
      saved={cachedCampaign ? saved : undefined} />}
  </section>;
}

function CampaignSessions({ campaignId, table, saved }: { campaignId: string; table: boolean; saved?: CampaignSyncState | undefined }) {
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
      .map(item => item.record as Session),
  };
  const sessions = [...(result?.data ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  const explicitId = query.get("session");
  const currentId = explicitId ?? (table ? sessions.find(row => row.status === "ready")?.id ?? sessions[0]?.id : undefined);

  function refresh() {
    setRevision(value => value + 1);
  }

  return <>
    <RequestStatus result={result} />
    {result?.data && <>
      {!sessions.length && <p>{t("sessions.empty")}</p>}
      {sessions.length > 0 && <label className="world-field">{t("sessions.pickSession")}
        <select value={sessions.some(row => row.id === currentId) ? currentId : ""} onChange={event => {
          const id = event.target.value;
          setQuery(id ? sessionQuery(campaignId, id) : { campaign: campaignId });
        }}>
          <option value="" disabled={table}>{t("sessions.selectSession")}</option>
          {sessions.map(row => <option key={row.id} value={row.id}>{row.name} · {t(`sessions.${row.status}`)}</option>)}
        </select>
      </label>}
      {!table && <form className="world-row" onSubmit={event => {
        event.preventDefault();
        if (!name.trim()) return;
        void creation.run(async () => {
          const saved = await save<Session>(path, { id: freshRecord().id, name });
          if (!mounted.current) return;
          setName("");
          refresh();
          setQuery(sessionQuery(campaignId, saved.id));
        });
      }}>
        <label className="world-field">{t("sessions.name")}
          <input required maxLength={120} value={name} disabled={creation.busy} onChange={event => setName(event.target.value)} />
        </label>
        <button disabled={creation.busy}>{t("sessions.create")}</button>
      </form>}
      <MutationError error={creation.error} />
    </>}
    {currentId && (!table || !online?.data || sessions.some(session => session.id === currentId)) &&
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
  const result = useRequest<Session>(path, revision);
  const session = result?.data ?? cached;
  if (!session) return <RequestStatus result={result} />;
  return table
    ? <TableSession session={session} />
    : <SessionEditor session={session} path={path} onSave={onSave} onRemove={() => {
      if (mounted.current) onRemove();
      else onSave();
    }}
      reload={() => setRevision(value => value + 1)} />;
}

function SessionEditor({ session, path, onSave, onRemove, reload }: {
  session: Session; path: string; onSave: () => void; onRemove: () => void; reload: () => void;
}) {
  const [draft, setDraft] = useState(session);
  const [step, setStep] = useState<Step>(steps[0]);
  const [saved, setSaved] = useState(false);
  const mutation = useMutation();
  const tooLong = steps.some(key => draft.prep[key].length > 20000);

  function edit(changes: Partial<Session>) {
    setDraft({ ...draft, ...changes });
    setSaved(false);
  }

  return <form className="world-stack" onSubmit={event => {
    event.preventDefault();
    if (tooLong || !draft.name.trim()) return;
    void mutation.run(async () => {
      const updated = await save<Session>(path, draft, true);
      setDraft(updated);
      setSaved(true);
      onSave();
    });
  }}>
    <fieldset className="world-plain world-stack" disabled={mutation.busy}>
      <div className="world-fields">
        <label className="world-field">{t("sessions.name")}
          <input required maxLength={120} value={draft.name} onChange={event => edit({ name: event.target.value })} />
        </label>
        <label className="world-field">{t("sessions.status")}
          <select value={draft.status} onChange={event => edit({ status: event.target.value === "ready" ? "ready" : "draft" })}>
            <option value="draft">{t("sessions.draft")}</option>
            <option value="ready">{t("sessions.ready")}</option>
          </select>
        </label>
      </div>
      <label className="world-field">{t("sessions.step")}
        <select value={step} onChange={event => setStep(event.target.value as Step)}>
          {steps.map(key => <option key={key} value={key}>{t(`sessions.${key}`)}</option>)}
        </select>
      </label>
      <BodyEditor key={step} campaignId={draft.campaignId} body={draft.prep[step]}
        onChange={body => edit({ prep: { ...draft.prep, [step]: body } })} />
      {tooLong && <p role="alert">{t("sessions.tooLong")}</p>}
      <div className="world-row">
        <button className="world-primary" disabled={tooLong}>{t("sessions.save")}</button>
        <Link to={"/table/notes?" + sessionQuery(draft.campaignId, draft.id)}>{t("sessions.openTable")}</Link>
        <button type="button" onClick={() => {
          if (!window.confirm(t("sessions.confirmRemove"))) return;
          void mutation.run(async () => { await remove<Session>(path, draft.version); onRemove(); });
        }}>{t("sessions.remove")}</button>
      </div>
    </fieldset>
    {saved && <p role="status">{t("sessions.saved")}</p>}
    <MutationError error={mutation.error} reload={() => {
      if (window.confirm(t("sessions.confirmReload"))) reload();
    }} />
  </form>;
}

function TableSession({ session }: { session: Session }) {
  const populated = steps.filter(step => session.prep[step].trim());
  return <article className="world-stack">
    <header className="world-heading">
      <h2>{session.name}</h2>
      <small>{t(`sessions.${session.status}`)}</small>
      <Link to={"/manage/sessions?" + sessionQuery(session.campaignId, session.id)}>{t("sessions.openManage")}</Link>
    </header>
    {!populated.length && <p>{t("sessions.noNotes")}</p>}
    <Suspense fallback={<p role="status">{t("world.loading")}</p>}>
      {populated.map((step, index) => <details className="world-panel" key={step} open={index === 0}>
        <summary>{t(`sessions.${step}`)}</summary>
        <MarkdownPreview campaignId={session.campaignId} body={session.prep[step]} table />
      </details>)}
    </Suspense>
  </article>;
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
