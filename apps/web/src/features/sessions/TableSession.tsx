import { PartyActions } from "../world-clock/PartyActions.js";
import { discoveries } from "./discoveries.js";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import { type Entity } from "@dmsp/shared";
import { getLanguage, t } from "../../core/i18n.js";
import { Badge, Button, Card, Chip, useConfirm, useToast } from "../../core/ui/index.js";
import { newSessionId } from "../../sync/index.js";
import { useLiveRecords, useSettledPending } from "../../sync/use-live.js";
import { activeRecord, useSavedCampaign } from "../../table-mode/campaign-data.js";
import { entitiesPath, useRequest } from "../world/requests.js";
import { insertMention, mentionQuery } from "../world/mentions.js";
import { sessionQuery, type Session } from "./SessionsPage.js";
import { LootForm, LootList } from "./LootForm.js";
import type { ImprovisedNpc, LootEntry } from "../../sync/index.js";

const ImprovisedNpcForm = lazy(() => import("./ImprovisedNpc.js"));
import { steps } from "./steps.js";
import { TableCast, TableCombats } from "./SessionCast.js";
import { EntitySheet } from "../world/EntitySheet.js";

const MarkdownPreview = lazy(() => import("../world/MarkdownPreview.js"));

export function formatLogTime(at: string) {
  return new Intl.DateTimeFormat(getLanguage(), { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(at));
}

function formatUnsavedDraft(draft: Session, base?: Session): string {
  const lines: string[] = [];
  const baseLogIds = new Set((base?.log ?? []).map(entry => entry.id));
  const baseLootIds = new Set((base?.loot ?? []).map(entry => entry.id));
  const baseNpcIds = new Set((base?.improvised ?? []).map(entry => entry.id));

  const newLogs = (draft.log ?? []).filter(entry => !baseLogIds.has(entry.id));
  const newLoot = (draft.loot ?? []).filter(entry => !baseLootIds.has(entry.id));
  const newNpcs = (draft.improvised ?? []).filter(entry => !baseNpcIds.has(entry.id));

  if (newLogs.length) {
    lines.push(`## ${t("session.log")}`);
    for (const entry of newLogs) lines.push(`- [${formatLogTime(entry.at)}] ${entry.text}`);
  }
  if (newLoot.length) {
    lines.push(`## ${t("loot.title")}`);
    for (const entry of newLoot) {
      const qty = entry.quantity > 1 ? ` ×${entry.quantity}` : "";
      const who = entry.recipient ? ` (${entry.recipient})` : "";
      lines.push(`- ${entry.item}${qty}${who}`);
    }
  }
  if (newNpcs.length) {
    lines.push(`## ${t("npc.improvised")}`);
    for (const npc of newNpcs) {
      lines.push(`- ${npc.name}${npc.line ? `: ${npc.line}` : ""}`);
    }
  }
  return lines.join("\n");
}

export function TableSession({ session, reload }: { session: Session; reload: () => void }) {
  const { campaignId } = session;
  const online = useMemo(() => [session], [session]);
  const live = useLiveRecords<Session>(campaignId, "sessions", online);
  const current = live.records[session.id] ?? session;
  const populated = steps.filter(step => current.prep[step].trim());
  const storageKey = "dmsp.session-view." + session.id;
  const [note, setNote] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const [range, setRange] = useState<ReturnType<typeof mentionQuery>>(null);
  const [entityId, setEntityId] = useState<string>();
  const cached = useSavedCampaign(campaignId);
  const names = useRequest<Entity[]>(range ? entitiesPath(campaignId) : null, 0, true);
  const cachedEntities = Object.values(cached?.records ?? {}).filter(item => item.table === "entities" && !item.record.deletedAt)
    .map(item => item.record as unknown as Entity);
  const cast = current.cast ?? [];
  const linkedCombats = current.combats ?? [];
  // Cast and difficulty read the campaign entities: the server when connected, else the prepared snapshot.
  const allEntities = useRequest<Entity[]>(cast.length || linkedCombats.length ? entitiesPath(campaignId) : null, 0, true);
  const entityMap = useMemo(() => new Map([...cachedEntities, ...allEntities?.data ?? []]
    .filter(entity => entity.deletedAt === null).map(entity => [entity.id, entity])), [cached, allEntities?.data]);
  const matches = range ? (names?.data ?? cachedEntities)
    .filter(entity => entity.name.toLocaleLowerCase().includes(range.query.toLocaleLowerCase())).slice(0, 6) : [];
  const toast = useToast();
  const [confirmDialog, confirm] = useConfirm();
  const [panel, setPanel] = useState<"npc" | "loot">();
  const draftPreview = useRef<HTMLTextAreaElement>(null);
  const issue = live.issues[session.id];
  const stuckDraft = live.drafts[session.id];
  const unsavedText = useMemo(() => {
    if (!issue) return "";
    const draftRecord = (stuckDraft?.record as Session | undefined) ?? current;
    const baseRecord = stuckDraft?.base as Session | undefined;
    return formatUnsavedDraft(draftRecord, baseRecord);
  }, [issue, stuckDraft, current]);

  const notified = useRef(false);
  useEffect(() => {
    if (live.status === "offline" && !notified.current) toast.info(t("sync.localSaved"));
    if (live.status === "offline") notified.current = true;
    if (live.status === "idle" && !live.pending) notified.current = false;
  }, [live.status, live.pending, toast]);
  const pending = useSettledPending(live.pending, live.status);

  useEffect(() => {
    const scroller = document.querySelector("main");
    const scrollKey = storageKey + ".scroll";
    const restore = requestAnimationFrame(() => { if (scroller) scroller.scrollTop = Number(localStorage.getItem(scrollKey)); });
    const save = () => { if (scroller) localStorage.setItem(scrollKey, String(scroller.scrollTop)); };
    scroller?.addEventListener("scroll", save, { passive: true });
    return () => { cancelAnimationFrame(restore); scroller?.removeEventListener("scroll", save); };
  }, [storageKey]);

  function update(change: (latest: Session) => Session) {
    return live.update(change(live.current.current[session.id] ?? session));
  }

  function showEntity(event: MouseEvent) {
    if (!(event.target instanceof Element) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest<HTMLAnchorElement>("a.world-chip");
    const id = link?.pathname.match(/^\/table\/world\/([^/]+)$/)?.[1];
    if (!id) return;
    event.preventDefault();
    event.stopPropagation();
    setEntityId(id);
  }

  /** Table rolls from notes can be copied into the journal (offline-safe, through the live session record). */
  const appendLog = current.status === "played" || issue ? undefined : (text: string) => {
    void update(latest => ({
      ...latest, log: [...(latest.log ?? []), { id: newSessionId(), at: new Date().toISOString(), text }],
    })).catch(() => {});
  };

  function logQuickBeat(label: string) {
    const entryId = newSessionId();
    void update(latest => ({
      ...latest, log: [...(latest.log ?? []), { id: entryId, at: new Date().toISOString(), text: label }],
    })).then(() => toast.success(t("session.quickLogged").replace("{beat}", label), {
      action: {
        label: t("journal.undo"),
        onClick: () => {
          void update(latest => ({
            ...latest, log: (latest.log ?? []).filter(entry => entry.id !== entryId),
          })).catch(() => {});
        },
      },
    }), () => {});
  }

  function toggleReveal(id: string) {
    void update(latest => {
      const revealed = latest.revealed ?? [];
      return { ...latest, revealed: revealed.some(item => item.id === id)
        ? revealed.filter(item => item.id !== id) : [...revealed, { id, at: new Date().toISOString() }] };
    }).catch(() => {});
  }

  function addNpc(npc: ImprovisedNpc, text: string) {
    const entryId = newSessionId();
    setPanel(undefined);
    void update(latest => ({
      ...latest, improvised: [...latest.improvised ?? [], npc],
      log: [...latest.log ?? [], { id: entryId, at: npc.at, text }],
    })).then(() => toast.success(t("npc.saved").replace("{name}", npc.name), { action: { label: t("journal.undo"), onClick: () => {
      void update(latest => ({
        ...latest, improvised: (latest.improvised ?? []).filter(entry => entry.id !== npc.id),
        log: (latest.log ?? []).filter(entry => entry.id !== entryId),
      })).catch(() => {});
    } } }), () => {});
  }

  function addLoot(entry: LootEntry) {
    void update(latest => ({ ...latest, loot: [...latest.loot ?? [], entry] }))
      .then(() => toast.success(t("loot.saved").replace("{item}", entry.item), { action: { label: t("journal.undo"), onClick: () => removeLoot(entry.id) } }),
        () => {});
  }

  function removeLoot(id: string) {
    void update(latest => ({ ...latest, loot: (latest.loot ?? []).filter(entry => entry.id !== id) })).catch(() => {});
  }

  async function copyUnsavedDraft() {
    if (!unsavedText) return;
    try {
      await navigator.clipboard.writeText(unsavedText);
      toast.success(t("sync.draftCopied"));
    } catch {
      draftPreview.current?.focus();
      draftPreview.current?.select();
      toast.info(t("sync.copyFailed"));
    }
  }

  async function discardStuckDraft() {
    if (!await confirm({
      title: t("sync.discardDraftConfirm"),
      message: t("sync.discardDraftHint"),
      tone: "danger",
      confirmLabel: t("sync.discardDraft"),
    })) return;
    await live.discard(session.id);
    toast.success(t("sync.draftDiscarded"));
    reload();
  }

  const open = current.status !== "played" && !issue;
  const quickBeats = [
    { key: "shortRest", icon: "hourglass" as const, label: t("session.beat.shortRest") },
    { key: "longRest", icon: "moon" as const, label: t("session.beat.longRest") },
    { key: "clueFound", icon: "eye" as const, label: t("session.beat.clueFound") },
    { key: "sceneChange", icon: "compass" as const, label: t("session.beat.sceneChange") },
  ];
  const allClues = discoveries(current.prep.discoveries);
  const revealedClues = allClues.filter(item => current.revealed?.some(entry => entry.id === item.id)).length;
  return <article className="world-stack session-live" onClickCapture={showEntity}>
    {confirmDialog}
    <header className="world-heading">
      <h1>{current.name}</h1>
      <Badge>{t(`sessions.${current.status}`)}</Badge>
      {pending > 0 && <Badge tone="warning" icon="warning">
        {t(pending === 1 ? "sync.pendingOne" : "sync.pending").replace("{count}", String(pending))}</Badge>}
      {issue && <Badge tone="danger" icon="warning">
        {t(issue.kind === "session_closed" ? "sync.sessionClosedBadge" : "sync.recordDeletedBadge")}</Badge>}
      {!issue && live.status === "error" && <Badge tone="danger" icon="error">{t("sync.localError")}</Badge>}
    </header>
    {issue && <Card title={t(issue.kind === "session_closed" ? "sync.sessionClosedTitle" : "sync.recordDeletedTitle")} icon="warning">
      <div className="world-stack" role="alert">
        <p>{t(issue.kind === "session_closed" ? "sync.sessionClosedHint" : "sync.recordDeletedHint")}</p>
        {unsavedText && <label className="world-field">{t("sync.unsavedNotes")}
          <textarea ref={draftPreview} readOnly rows={Math.min(10, Math.max(3, unsavedText.split("\n").length))} value={unsavedText} />
        </label>}
        <div className="world-row">
          {unsavedText && <Button icon="scroll" onClick={() => void copyUnsavedDraft()}>{t("sync.copyDraft")}</Button>}
          <Button variant="danger" icon="delete" onClick={() => void discardStuckDraft()}>{t("sync.discardDraft")}</Button>
        </div>
      </div>
    </Card>}
    {open && <div className="world-row session-quick">
      <Button icon="user" aria-expanded={panel === "npc"} onClick={() => setPanel(panel === "npc" ? undefined : "npc")}>{t("npc.improvised")}</Button>
      <Button icon="gem" aria-expanded={panel === "loot"} onClick={() => setPanel(panel === "loot" ? undefined : "loot")}>{t("loot.record")}</Button>
      <Link className="ui-button ui-secondary" to={"/table/journal?" + new URLSearchParams({ campaign: campaignId })}>{t("journal.title")}</Link>
    </div>}
    {open && panel === "npc" && <Card><Suspense fallback={<p role="status">{t("world.loading")}</p>}>
      <ImprovisedNpcForm campaignId={campaignId} onSave={addNpc} onCancel={() => setPanel(undefined)} />
    </Suspense></Card>}
    {open && panel === "loot" && <Card title={t("loot.record")}>
      <LootForm campaignId={campaignId} table onAdd={addLoot} onCancel={() => setPanel(undefined)} />
    </Card>}
    {open && <PartyActions campaignId={campaignId} sessionId={current.id}
      disabled={live.pending > 0 || live.status !== "idle"} changed={reload} />}
    {linkedCombats.length > 0 && <TableCombats ids={linkedCombats} entities={entityMap} campaignId={campaignId} />}
    <TableCast cast={cast} entities={entityMap} campaignId={campaignId} onOpen={setEntityId} />
    <div className="session-live-columns">
      <Card>
        <h2 className="session-prep-title">{t("sessions.prep")}</h2>
        {!populated.length && <p>{t("sessions.noNotes")}</p>}
        <Suspense fallback={<p role="status">{t("world.loading")}</p>}>
          {populated.map(key => <section key={key} className="session-live-step" aria-labelledby={"session-step-" + key}>
            <h3 id={"session-step-" + key} className="session-step-heading">
              <span>{t(`sessions.${key}`)}</span>
              {key === "discoveries" && allClues.length > 0 && (
                <Badge tone={revealedClues === allClues.length ? "ok" : "neutral"}>
                  {t("session.clueProgress").replace("{revealed}", String(revealedClues)).replace("{total}", String(allClues.length))}
                </Badge>
              )}
            </h3>
            {key === "discoveries" ? <SessionDiscoveries session={current} table onReveal={open ? toggleReveal : undefined} />
              : <MarkdownPreview campaignId={campaignId} body={current.prep[key]} table onAppend={appendLog} />}
          </section>)}
        </Suspense>
      </Card>
      <Card>
        <h3>{t("session.log")}</h3>
        {open && <div className="session-quick-beats" role="group" aria-label={t("session.quickBeats")}>
          {quickBeats.map(beat => (
            <Button key={beat.key} variant="ghost" icon={beat.icon} className="session-beat-btn"
              aria-label={t("session.quickLogAria").replace("{beat}", beat.label)}
              onClick={() => logQuickBeat(beat.label)}>
              {beat.label}
            </Button>
          ))}
        </div>}
        {open && <form className="world-stack" onSubmit={event => {
          event.preventDefault();
          if (!note.trim()) return;
          const text = note.trim();
          void update(latest => ({
            ...latest, log: [...(latest.log ?? []), { id: newSessionId(), at: new Date().toISOString(), text }],
          })).then(() => setNote(previous => previous.trim() === text ? "" : previous), () => {});
          setRange(null);
        }}>
          <label className="world-field">{t("session.addNote")}
            <textarea ref={input} value={note} rows={3} maxLength={20000} placeholder={t("world.mentionHint")}
              onChange={event => {
                setNote(event.target.value);
                setRange(mentionQuery(event.target.value, event.target.selectionStart, event.target.selectionEnd));
              }} />
          </label>
          {matches.length > 0 && <div className="world-row">{matches.map(entity => <Button key={entity.id} onClick={() => {
            if (!range) return;
            const updated = insertMention(note, range, entity);
            setNote(updated.body);
            setRange(null);
            requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(updated.caret, updated.caret); });
          }}>{entity.name}</Button>)}</div>}
          <Button type="submit" variant="primary" disabled={!note.trim()}>{t("session.addNote")}</Button>
        </form>}
        <SessionLog session={current} table />
      </Card>
    </div>
    {(current.loot?.length ?? 0) > 0 && <Card title={t("loot.title")}>
      <LootList entries={current.loot ?? []} campaignId={campaignId} table onRemove={open ? removeLoot : undefined} />
    </Card>}
    <Link to={"/manage/sessions?" + sessionQuery(campaignId, session.id)}>{t("sessions.openManage")}</Link>
    {entityId && <EntitySheet key={entityId} campaignId={campaignId} id={entityId} onAppend={appendLog}
      cached={activeRecord(cached, "entities", entityId) as Entity | undefined} close={() => setEntityId(undefined)} />}
  </article>;
}

export function SessionDiscoveries({ session, table, onReveal }: {
  session: Session; table?: boolean; onReveal?: (id: string) => void;
}) {
  return <Suspense fallback={<p role="status">{t("world.loading")}</p>}>
    <ul className="session-discoveries">{discoveries(session.prep.discoveries).map(item => {
      const revealed = session.revealed?.find(entry => entry.id === item.id);
      return <li key={item.id} data-revealed={revealed ? true : undefined}>
        {onReveal && session.status !== "played"
          ? <Chip icon={revealed ? "check" : "eye"} selected={!!revealed} onClick={() => onReveal(item.id)}>
            {t(revealed ? "session.revealed" : "session.reveal")}
          </Chip>
          : <Badge>{t(revealed ? "session.revealed" : "sessions.unrevealed")}</Badge>}
        <MarkdownPreview campaignId={session.campaignId} body={item.text} table={table} />
        {revealed && <time dateTime={revealed.at}>{formatLogTime(revealed.at)}</time>}
      </li>;
    })}</ul>
  </Suspense>;
}

export function SessionLog({ session, table }: { session: Session; table?: boolean }) {
  return <Suspense fallback={<p role="status">{t("world.loading")}</p>}>
    <ol className="session-log">{[...session.log ?? []].reverse().map(entry => <li key={entry.id}>
      <time dateTime={entry.at}>{formatLogTime(entry.at)}</time>
      <MarkdownPreview campaignId={session.campaignId} body={entry.text} table={table} />
    </li>)}</ol>
  </Suspense>;
}
