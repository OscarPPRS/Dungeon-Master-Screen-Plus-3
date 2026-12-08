import { API_BASE, ROUTES, type MapAsset, type Page, type SyncFields } from "@dmsp/shared";
import { api, ApiRequestError } from "../../core/api.js";
import { t } from "../../core/i18n.js";

export function paths(campaignId: string) {
  const scoped = (route: string) => route.replace(":campaignId", encodeURIComponent(campaignId));
  return { maps: scoped(ROUTES.maps), assets: scoped(ROUTES.assets) };
}

export async function listAll<T>(path: string, signal?: AbortSignal): Promise<T[]> {
  const records: T[] = [];
  let cursor: string | null = null;
  do {
    const page: Page<T> = await api(path + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""), { signal });
    records.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return records;
}

export function save<T>(path: string, method: "POST" | "PUT", record: T) {
  return api<T>(path, { method, body: JSON.stringify(record) });
}

export function freshRecord(): SyncFields {
  // randomUUID is restricted to secure contexts, while Table mode also runs on a LAN over HTTP.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 15) | 64;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  const id = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  const now = new Date().toISOString();
  return { id, createdAt: now, updatedAt: now, version: 0, deletedAt: null };
}

export async function uploadAsset(path: string, file: File) {
  const body = new FormData();
  body.append("id", freshRecord().id);
  body.append("file", file);
  const response = await fetch(API_BASE + path, { method: "POST", body });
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
