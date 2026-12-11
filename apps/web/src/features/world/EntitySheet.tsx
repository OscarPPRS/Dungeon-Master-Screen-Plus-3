/**
 * Side sheet with an entity's reader view, opened over the current page (session notes, campaign tree).
 *   <EntitySheet campaignId={id} id={entityId} close={() => setOpen(undefined)} table />
 * `cached` shows a prepared copy while offline; `actions` adds buttons under the title.
 */
import { lazy, Suspense, useEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Entity } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { IconButton } from "../../core/ui/index.js";
import { SheetResize } from "../../core/ui/SheetResize.js";
import { entitiesPath, useRequest, worldUrl } from "./requests.js";
import { EntryDetails } from "./WorldEntryDetails.js";
import "./world.css";

const MarkdownPreview = lazy(() => import("./MarkdownPreview.js"));

export function EntitySheet({ campaignId, id, cached, close, onAppend, table = true, name = "session", revision, actions }: {
  campaignId: string; id: string; cached?: Entity; close: () => void; onAppend?: (text: string) => void;
  table?: boolean; name?: string; revision?: number; actions?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const result = useRequest<Entity>(entitiesPath(campaignId) + "/" + id, revision, false, 0, true);
  const entity = result?.data ?? cached;
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="ui-dialog anim-dialog world-entity-sheet world-reader" aria-label={entity?.name ?? t("session.entity")}
    onCancel={event => { event.preventDefault(); close(); }}>
    <div className="world-entity-scroll">
      <header className="world-heading">
        <h2>{entity?.name ?? t("session.entity")}</h2>
        <IconButton icon="close" label={t("combat.close")} onClick={close} />
      </header>
      {actions}
      {entity?.summary && <p className="world-entry-summary">{entity.summary}</p>}
      {entity && <EntryDetails entity={entity} context={{ campaignId, table, revision }} />}
      {entity?.body.trim() && <Suspense fallback={<p role="status">{t("world.loading")}</p>}>
        <MarkdownPreview body={entity.body} campaignId={campaignId} table={table} onAppend={onAppend} />
      </Suspense>}
      <Link to={worldUrl(campaignId, id, table)}>{t("session.openEntity")}</Link>
    </div>
    <SheetResize sheet={dialog} mode={table ? "table" : "manage"} name={name} />
  </dialog>;
}
