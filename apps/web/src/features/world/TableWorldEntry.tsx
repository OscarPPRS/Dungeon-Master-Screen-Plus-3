import type { Entity } from "@dmsp/shared";
import { RequestStatus } from "./controls.js";
import { entitiesPath, useRequest } from "./requests.js";
import { WorldEntry } from "./WorldEntry.js";

export function TableWorldEntry({ campaignId, entityId }: { campaignId: string; entityId: string }) {
  const request = useRequest<Entity>(entitiesPath(campaignId) + "/" + encodeURIComponent(entityId));
  return request?.data ? <WorldEntry key={entityId} entity={request.data} table /> : <RequestStatus result={request} />;
}
