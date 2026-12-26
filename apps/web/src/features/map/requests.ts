import { API_BASE, ROUTES, newUuid, type CampaignMap, type Entity, type MapAsset, type MapVersion, type Page, type SyncFields } from "@dmsp/shared";
import { api, ApiRequestError } from "../../core/api.js";
import { t } from "../../core/i18n.js";

export function paths(campaignId: string) {
  const scoped = (route: string) => route.replace(":campaignId", encodeURIComponent(campaignId));
  return { maps: scoped(ROUTES.maps), assets: scoped(ROUTES.assets) };
}

/** `GET maps/cover`: the first map by `sort` and name, and its first version (null when missing). */
export type MapCoverData = { map: CampaignMap | null; version: MapVersion | null };

/** `GET maps/:mapId/linked-entities`: the fields a pin draws for its linked entity. */
export type EntitySummary = Pick<Entity, "id" | "name" | "type">;

export async function listAll<T>(path: string, signal?: AbortSignal): Promise<T[]> {
  const records: T[] = [];
  let cursor: string | null = null;
  do {
    const page: Page<T> = await api(path + (cursor ? (path.includes("?") ? "&" : "?") + "cursor=" + encodeURIComponent(cursor) : ""), { signal });
    records.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return records;
}

export function save<T>(path: string, method: "POST" | "PUT", record: T) {
  return api<T>(path, { method, body: JSON.stringify(record) });
}

export function freshRecord(): SyncFields {
  const now = new Date().toISOString();
  return { id: newUuid(), createdAt: now, updatedAt: now, version: 0, deletedAt: null };
}

export async function uploadAsset(path: string, file: File) {
  const body = new FormData();
  body.append("id", freshRecord().id);
  body.append("file", file);
  const response = await fetch(API_BASE + path, { method: "POST", body, headers: { "x-dmsp-client": "web" } });
  if (!response.ok) throw new ApiRequestError(response.status, "upload_failed", response.statusText);
  return await response.json() as MapAsset;
}

export function errorText(error: unknown) {
  if (error instanceof ApiRequestError) {
    if (error.code === "version_conflict") return t("map.conflict");
    if (error.code === "invalid_reference") return t("map.invalidReference");
    if (error.status === 413) return t("map.fileTooLarge");
    if (error.status === 415) return t("map.invalidImage");
  }
  return t("map.requestFailed");
}
