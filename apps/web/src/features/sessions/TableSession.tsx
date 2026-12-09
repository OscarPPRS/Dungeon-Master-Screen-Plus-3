import { lazy, Suspense, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import { type Entity } from "@dmsp/shared";
import { getLanguage, t } from "../../core/i18n.js";
import { Badge, Button, Card, Chip, IconButton, useToast } from "../../core/ui/index.js";
import { newSessionId } from "../../sync/index.js";
import { useLiveRecords, useSettledPending } from "../../sync/use-live.js";
import { activeRecord, useSavedCampaign } from "../../table-mode/campaign-data.js";
import { entitiesPath, useRequest, worldUrl } from "../world/requests.js";
import { insertMention, mentionQuery } from "../world/mentions.js";
import { sessionQuery, type Session } from "./SessionsPage.js";
import { steps, type Step } from "./steps.js";

const MarkdownPreview = lazy(() => import("../world/MarkdownPreview.js"));

export function formatLogTime(at: string) {
  return new Intl.DateTimeFormat(getLanguage(), { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(at));
}

export function TableSession({ session }: { session: Session }) {
  const { campaignId } = session;
  const online = useMemo(() => [session], [session]);
  const live = useLiveRecords<Session>(campaignId, "sessions", online);
  const current = live.records[session.id] ?? session;
  const populated = steps.filter(step => current.prep[step].trim());
  const storageKey = "dmsp.session-view." + session.id;
  const [step, setStep] = useState<Step>(() => {
    const value = localStorage.getItem(storageKey);
    return steps.find(key => key === value && session.prep[key].trim()) ?? populated[0] ?? steps[0];
  });
  const [note, setNote] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const [range, setRange] = useState<ReturnType<typeof mentionQuery>>(null);
  const [entityId, setEntityId] = useState<string>();
  const cached = useSavedCampaign(campaignId);
  const names = useRequest<Entity[]>(range ? entitiesPath(campaignId) : null, 0, true);
  const cachedEntities = Object.values(cached?.records ?? {}).filter(item => item.table === "entities" && !item.record.deletedAt)
    .map(item => item.record as unknown as Entity);
  const matches = range ? (names?.data ?? cachedEntities)
    .filter(entity => entity.name.toLocaleLowerCase().includes(range.query.toLocaleLowerCase())).slice(0, 6) : [];
  const toast = useToast();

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

  function toggleReveal(id: string) {
    void update(latest => {
      const revealed = latest.revealed ?? [];
      return { ...latest, revealed: revealed.some(item => item.id === id)
        ? revealed.filter(item => item.id !== id) : [...revealed, { id, at: new Date().toISOString() }] };
    }).catch(() => {});
  }

  const discoveryOccurrences = new Map<number, number>();
  const discoveries = step === "discoveries" ? current.prep.discoveries.split("\n")
    .map(line => line.trim().replace(/^[-*+]\s+(?:\[[ xX]\]\s*)?/, ""))
    .filter(Boolean)
    .map(text => {
      let hash = 2166136261;
      for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
      const occurrence = (discoveryOccurrences.get(hash) ?? 0) + 1;
      discoveryOccurrences.set(hash, occurrence);
      return { text, id: "discovery-" + (hash >>> 0).toString(16) + "-" + occurrence };
    }) : [];

  return <article className="world-stack session-live" onClickCapture={showEntity}>
    <header className="world-heading">
      <h1>{current.name}</h1>
      <Badge>{t(`sessions.${current.status}`)}</Badge>
      {pending > 0 && <Badge tone="warning" icon="warning">
        {t(pending === 1 ? "sync.pendingOne" : "sync.pending").replace("{count}", String(pending))}</Badge>}
      {live.status === "error" && <Badge tone="danger" icon="error">{t("sync.localError")}</Badge>}
    </header>
    <div className="session-live-columns">
      <Card>
        <nav className="session-live-tabs" aria-label={t("sessions.step")}>
          {populated.map(key => <Chip key={key} selected={step === key} onClick={() => {
            setStep(key); localStorage.setItem(storageKey, key);
          }}>{t(`sessions.${key}`)}</Chip>)}
        </nav>
        {!populated.length && <p>{t("sessions.noNotes")}</p>}
        <Suspense fallback={<p role="status">{t("world.loading")}</p>}>
          {step === "discoveries" ? <ul className="session-discoveries">{discoveries.map(item => {
            const revealed = current.revealed?.find(entry => entry.id === item.id);
            return <li key={item.id} data-revealed={revealed ? true : undefined}>
              <Chip icon={revealed ? "check" : "eye"} selected={!!revealed} onClick={() => toggleReveal(item.id)}>
                {t(revealed ? "session.revealed" : "session.reveal")}
              </Chip>
              <MarkdownPreview campaignId={campaignId} body={item.text} table />
              {revealed && <time dateTime={revealed.at}>{formatLogTime(revealed.at)}</time>}
            </li>;
          })}</ul> : <MarkdownPreview campaignId={campaignId} body={current.prep[step]} table />}
        </Suspense>
      </Card>
      <Card>
        <h3>{t("session.log")}</h3>
        <form className="world-stack" onSubmit={event => {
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
        </form>
        <Suspense fallback={<p role="status">{t("world.loading")}</p>}>
          <ol className="session-log">{[...current.log ?? []].reverse().map(entry => <li key={entry.id}>
            <time dateTime={entry.at}>{formatLogTime(entry.at)}</time>
            <MarkdownPreview campaignId={campaignId} body={entry.text} table />
          </li>)}</ol>
        </Suspense>
      </Card>
    </div>
    <Link to={"/manage/sessions?" + sessionQuery(campaignId, session.id)}>{t("sessions.openManage")}</Link>
    {entityId && <EntitySheet key={entityId} campaignId={campaignId} id={entityId}
      cached={activeRecord(cached, "entities", entityId) as Entity | undefined} close={() => setEntityId(undefined)} />}
  </article>;
}

function EntitySheet({ campaignId, id, cached, close }: { campaignId: string; id: string; cached?: Entity; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const result = useRequest<Entity>(entitiesPath(campaignId) + "/" + id);
  const entity = result?.data ?? cached;
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="ui-dialog anim-dialog session-entity-sheet" aria-label={entity?.name ?? t("session.entity")}
    onCancel={event => { event.preventDefault(); close(); }}>
    <header className="world-heading">
      <h2>{entity?.name ?? t("session.entity")}</h2>
      <IconButton icon="close" label={t("combat.close")} onClick={close} />
    </header>
    {entity && <Suspense fallback={<p role="status">{t("world.loading")}</p>}>
      <MarkdownPreview body={entity.body} campaignId={campaignId} table />
    </Suspense>}
    <Link to={worldUrl(campaignId, id, true)}>{t("session.openEntity")}</Link>
  </dialog>;
}
