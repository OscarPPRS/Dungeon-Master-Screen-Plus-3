import type { ReactNode } from "react";
import type { Entity } from "@dmsp/shared";
import { useSavedRecord } from "../../sync/use-hub.js";
import { Mark } from "../../core/ui/index.js";
import { RequestStatus, typeLabel } from "./controls.js";
import { entityMark } from "./EntityRow.js";
import MarkdownPreview from "./MarkdownPreview.js";
import { entitiesPath, useRequest } from "./requests.js";
import { WorldEntry } from "./WorldEntry.js";
import { EntryDetails } from "./WorldEntryDetails.js";

export function TableWorldEntry({ campaignId, entityId, action }: { campaignId: string; entityId: string; action?: ReactNode }) {
  const request = useRequest<Entity>(entitiesPath(campaignId) + "/" + encodeURIComponent(entityId));
  const saved = useSavedRecord(request?.error ? campaignId : null, "entities", entityId) as Entity | undefined;
  if (request?.data) return <WorldEntry key={entityId} entity={request.data} action={action} table />;
  return saved ? <SavedEntry entity={saved} /> : <RequestStatus result={request} />;
}

/** What the device has saved of an entry; its relations, zone and clocks need the server. */
function SavedEntry({ entity }: { entity: Entity }) {
  return <article className="world-feature world-reader">
    <header className="world-entry-header">
      <Mark {...entityMark(entity)} />
      <div className="world-entry-title">
        <h2>{entity.name}</h2>
        <p className="world-muted">{typeLabel(entity.type)}</p>
        {entity.summary && <p className="world-entry-summary">{entity.summary}</p>}
      </div>
    </header>
    <EntryDetails entity={entity} context={{ campaignId: entity.campaignId, table: true }} />
    {entity.body.trim() && <section>
      <MarkdownPreview campaignId={entity.campaignId} body={entity.body} table />
    </section>}
  </article>;
}
