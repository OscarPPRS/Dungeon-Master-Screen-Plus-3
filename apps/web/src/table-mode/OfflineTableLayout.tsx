import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { Button, Icon, IconButton } from "../core/ui/index.js";
import { t } from "../core/i18n.js";
import { TableLayout } from "../core/layouts.js";
import { campaignKey } from "../features/world/requests.js";
import {
  TableDataPreparationContext,
  type TableDataAvailability,
  type TableDataPreparation,
  type TableDataScope,
} from "./data-preparation.js";
import { installTableApp, TableConnection, useServerConnection, useTableShell } from "./shell-client.js";
import { useLiveHub } from "../sync/use-hub.js";
import { QuickNote } from "./QuickNote.js";
import { campaignPreparation } from "./campaign-data.js";
import "./offline.css";

function DataPreparation({ connected }: { connected: boolean }) {
  const [query] = useSearchParams();
  const campaignId = query.get("campaign") ?? localStorage.getItem(campaignKey);
  const sessionId = query.get("session") ?? undefined;
  const scope = useMemo(() => campaignId ? { campaignId, sessionId } : null, [campaignId, sessionId]);
  const selection = new URLSearchParams();
  if (campaignId) selection.set("campaign", campaignId);
  if (campaignId && sessionId) selection.set("session", sessionId);
  const provider = useContext(TableDataPreparationContext);

  return <section>
    <h3>{t("tableOffline.data")}</h3>
    {!provider && <p>{t("tableOffline.data.unavailable")}</p>}
    {!scope && <p>{t("tableOffline.data.noCampaign")}</p>}
    {scope && provider && <DataStatus key={JSON.stringify(scope)} scope={scope} connected={connected} provider={provider} />}
    <Link to={{ pathname: "/table/notes", search: selection.toString() }}>
      {t("tableOffline.select")}
    </Link>
  </section>;
}

function DataStatus({ scope, connected, provider }: {
  scope: TableDataScope;
  connected: boolean;
  provider: TableDataPreparation;
}) {
  const [availability, setAvailability] = useState<TableDataAvailability>();
  const [pending, setPending] = useState(false);
  const [revision, setRevision] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let request: AbortController | undefined;
    function inspect() {
      request?.abort();
      const current = new AbortController();
      request = current;
      void provider.inspect(scope, current.signal).then(result => {
        if (!current.signal.aborted) setAvailability(result);
      }, () => {
        if (!current.signal.aborted) setAvailability({ state: "error" });
      });
    }
    const unsubscribe = provider.subscribe(scope, inspect);
    window.addEventListener("focus", inspect);
    inspect();
    return () => {
      unsubscribe();
      request?.abort();
      window.removeEventListener("focus", inspect);
    };
  }, [provider, scope, revision]);

  async function prepare() {
    setPending(true);
    setFailed(false);
    try {
      await provider.prepare(scope);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
      setRevision(value => value + 1);
    }
  }

  const state = failed ? "error" : availability?.state === "preparing" || pending
    ? "preparing" : availability?.state ?? "checking";
  const progress = availability?.state === "preparing" ? availability.percent : undefined;
  return <>
    <p>{t(scope.sessionId ? "tableOffline.data.session" : "tableOffline.data.campaign")}</p>
    <p role="status">{t(state === "ready" ? "tableOffline.data.savedNotes" : `tableOffline.data.${state}`)}</p>
    {state === "preparing" && <progress max={100} value={progress} aria-label={t("tableOffline.data.preparing")} />}
    <Button disabled={!connected || state === "checking" || state === "preparing"} onClick={() => void prepare()}>
      {t(scope.sessionId ? "tableOffline.prepareSession" : "tableOffline.prepareCampaign")}
    </Button>
  </>;
}

function OfflineDialog({ close, children }: { close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="ui-dialog anim-dialog offline-table-dialog" aria-labelledby="offline-table-title"
    onCancel={event => { event.preventDefault(); close(); }}>
    <header className="ui-dialog-head">
      <h2 id="offline-table-title">{t("tableOffline.title")}</h2>
      <IconButton icon="close" label={t("combat.close")} onClick={close} />
    </header>
    {children}
  </dialog>;
}

export function OfflineTableLayout() {
  const [open, setOpen] = useState(false);
  const connection = useServerConnection();
  const [query] = useSearchParams();
  const campaignId = query.get("campaign") ?? localStorage.getItem(campaignKey);
  const { hub, pending, status } = useLiveHub(campaignId);
  const { pathname } = useLocation();
  // Combat and session pages show their own changes; elsewhere a failed send would go unnoticed.
  const ownStatus = /^\/table\/(combat|notes)(\/|$)/.test(pathname);
  useEffect(() => {
    if (connection === "online") void hub?.flush();
  }, [hub, connection]);
  const { shell, preparing, installed, canInstall, prepareShell, clearInstall } = useTableShell();
  const canPrepare = shell === "missing" || shell === "error" || shell === "ready";
  const notice = connection === "offline" || connection === "unreachable" ? t(`tableOffline.connection.${connection}`)
    : status === "error" && !ownStatus ? t("sync.localError") : undefined;
  return <TableConnection.Provider value={connection}>
    <TableDataPreparationContext.Provider value={campaignPreparation}><div className="offline-table">
    {notice && <button type="button" className="offline-table-status" aria-label={notice} onClick={() => setOpen(true)}>
      <Icon name="warning" /><span role="status">{notice}</span>
    </button>}
    {open && <OfflineDialog close={() => setOpen(false)}>
      {pending > 0 && <section>
        <h3>{t(pending === 1 ? "sync.pendingOne" : "sync.pending").replace("{count}", String(pending))}</h3>
        <Button disabled={connection !== "online" || status === "saving"} onClick={() => void hub?.flush()}>{t("tableOffline.send")}</Button>
      </section>}
      <section>
        <h3>{t("tableOffline.app")}</h3>
        <p role="status">{t(preparing ? "tableOffline.app.preparing" : `tableOffline.app.${shell}`)}</p>
        {canPrepare && <Button disabled={preparing || (shell !== "ready" && connection === "offline")}
          onClick={() => void prepareShell()}>
          {t(shell === "ready" ? "tableOffline.verifyApp" : "tableOffline.prepareApp")}
        </Button>}
        {!installed && canInstall && <Button onClick={() => {
          clearInstall();
          void installTableApp().catch(() => undefined);
        }}>{t("tableOffline.install")}</Button>}
        {!installed && !canInstall && canPrepare && <p>{t("tableOffline.installHint")}</p>}
      </section>
      <DataPreparation connected={connection === "online"} />
    </OfflineDialog>}
    <TableLayout onOffline={() => setOpen(true)}
      actions={campaignId && !pathname.startsWith("/table/notes") && <QuickNote key={campaignId} campaignId={campaignId} />} />
  </div></TableDataPreparationContext.Provider></TableConnection.Provider>;
}
