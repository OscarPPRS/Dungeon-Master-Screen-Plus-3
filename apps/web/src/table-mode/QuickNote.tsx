import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ROUTES } from "@dmsp/shared";
import { t } from "../core/i18n.js";
import { Button, IconButton, useToast } from "../core/ui/index.js";
import type { Session } from "../features/sessions/SessionsPage.js";
import { useRequest } from "../features/world/requests.js";
import { newSessionId } from "../sync/index.js";
import { useLiveRecords } from "../sync/use-live.js";

/** Adds a line to the open session's log from any Table page, offline too. */
export function QuickNote({ campaignId }: { campaignId: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  return <>
    <IconButton ref={trigger} variant="secondary" icon="notes" label={t("quickNote.title")} title={t("quickNote.title")}
      aria-haspopup="dialog" onClick={() => setOpen(true)} />
    {open && <QuickNoteDialog campaignId={campaignId} text={text} setText={setText} close={close} />}
  </>;
}

/** `text` lives in the parent, so closing by accident does not lose what was written. */
function QuickNoteDialog({ campaignId, text, setText, close }: {
  campaignId: string; text: string; setText: (text: string) => void; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const saving = useRef(false);
  const toast = useToast();
  // The server's list covers sessions this device has not saved yet.
  const online = useRequest<Session[]>(ROUTES.sessions.replace(":campaignId", campaignId) + "/journal");
  const live = useLiveRecords<Session>(campaignId, "sessions", online?.data);
  const session = useMemo(() => {
    const openSessions = Object.values(live.records)
      .filter(row => row.status !== "played" && !live.issues[row.id])
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const last = localStorage.getItem("dmsp.activeSession." + campaignId);
    return openSessions.find(row => row.id === last) ?? openSessions.find(row => row.status === "ready") ?? openSessions[0];
  }, [live.records, live.issues, campaignId]);
  useEffect(() => { dialog.current?.showModal(); }, []);

  function save() {
    const note = text.trim();
    if (!note || !session || saving.current) return;
    saving.current = true;
    const latest = live.current.current[session.id] ?? session;
    void live.update({ ...latest, log: [...latest.log ?? [], { id: newSessionId(), at: new Date().toISOString(), text: note }] })
      .then(() => {
        setText("");
        toast.success(t("quickNote.saved").replace("{name}", latest.name));
        close();
      }, () => toast.error(t("sync.localError")))
      .finally(() => { saving.current = false; });
  }

  return <dialog ref={dialog} className="ui-dialog anim-dialog offline-table-dialog" aria-labelledby="quick-note-title"
    onCancel={event => { event.preventDefault(); close(); }}>
    <form className="world-stack" onSubmit={event => { event.preventDefault(); save(); }}>
      <div className="ui-dialog-head"><h2 id="quick-note-title">{t("quickNote.title")}</h2></div>
      {session ? <label className="world-field">{t("quickNote.for").replace("{name}", session.name)}
        <textarea autoFocus rows={3} maxLength={20000} value={text} onChange={event => setText(event.target.value)}
          onKeyDown={event => {
            if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
            event.preventDefault();
            save();
          }} />
      </label> : online && <p role="status">{t("quickNote.noSession")}</p>}
      <div className="ui-dialog-actions">
        <Button onClick={close}>{t("ui.confirm.cancel")}</Button>
        {session || !online ? <Button type="submit" variant="primary" disabled={!session || !text.trim()}>{t("session.addNote")}</Button>
          : <Link className="ui-button ui-primary" to={"/table/notes?" + new URLSearchParams({ campaign: campaignId })} onClick={close}>
            {t("nav.sessions")}</Link>}
      </div>
    </form>
  </dialog>;
}
