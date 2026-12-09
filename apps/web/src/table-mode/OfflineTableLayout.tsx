import { useContext, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Badge, Icon } from "../core/ui/index.js";
import { t } from "../core/i18n.js";
import { TableLayout } from "../core/layouts.js";
import { campaignKey } from "../features/world/requests.js";
import {
  TableDataPreparationContext,
  type TableDataAvailability,
  type TableDataPreparation,
  type TableDataScope,
} from "./data-preparation.js";
import { installTableApp, useServerConnection, useTableShell } from "./shell-client.js";
import { openLiveStore } from "../sync/live.js";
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
    <strong>{t("tableOffline.data")}</strong>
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
    <button type="button" disabled={!connected || state === "checking" || state === "preparing"} onClick={() => void prepare()}>
      {t(scope.sessionId ? "tableOffline.prepareSession" : "tableOffline.prepareCampaign")}
    </button>
  </>;
}

export function OfflineTableLayout() {
  const connection = useServerConnection();
  const [query] = useSearchParams();
  const campaignId = query.get("campaign") ?? localStorage.getItem(campaignKey);
  useEffect(() => {
    if (!campaignId || connection !== "online") return;
    void openLiveStore(campaignId).then(async store => {
      try { await store.flush(); }
      finally { store.close(); }
    }).catch(() => {});
  }, [campaignId, connection]);
  const { shell, preparing, installed, canInstall, prepareShell, clearInstall } = useTableShell();
  const canPrepare = shell === "missing" || shell === "error" || shell === "ready";
  return <TableDataPreparationContext.Provider value={campaignPreparation}><div className="offline-table">
    <details className="offline-table-controls" data-connection={connection}>
      <summary aria-label={t("tableOffline.title") + " · " + t(`tableOffline.connection.${connection}`)}>
        <Icon name={connection === "online" ? "success" : connection === "checking" ? "info" : "warning"} />
        <span className="offline-table-label">{t("tableOffline.title")}</span>
        <span role="status"><Badge tone={connection === "online" || connection === "checking" ? "neutral" : "warning"}>
          {t(`tableOffline.connection.${connection}`)}</Badge></span>
      </summary>
      <div className="offline-table-panel">
        <section>
          <strong>{t("tableOffline.app")}</strong>
          <p role="status">{t(preparing ? "tableOffline.app.preparing" : `tableOffline.app.${shell}`)}</p>
          {canPrepare && <button type="button" disabled={preparing || (shell !== "ready" && connection === "offline")}
            onClick={() => void prepareShell()}>
            {t(shell === "ready" ? "tableOffline.verifyApp" : "tableOffline.prepareApp")}
          </button>}
          {installed && <p>{t("tableOffline.installed")}</p>}
          {!installed && canInstall && <button type="button" onClick={() => {
            clearInstall();
            void installTableApp().catch(() => undefined);
          }}>{t("tableOffline.install")}</button>}
          {!installed && !canInstall && canPrepare && <p>{t("tableOffline.installHint")}</p>}
        </section>
        <DataPreparation connected={connection === "online"} />
      </div>
    </details>
    <TableLayout />
  </div></TableDataPreparationContext.Provider>;
}
