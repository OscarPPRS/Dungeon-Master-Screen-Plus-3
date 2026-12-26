import { useEffect, useState } from "react";
import { API_BASE, ROUTES, type Page } from "@dmsp/shared";
import { api, ApiRequestError } from "../../core/api.js";
import { t } from "../../core/i18n.js";

export const campaignKey = "dmsp.campaignId";
export const campaignsChanged = "dmsp:campaigns-changed";
export const entitiesPath = (campaignId: string) => ROUTES.entities.replace(":campaignId", encodeURIComponent(campaignId));
export const culturesPath = (campaignId: string) => ROUTES.nameCultures.replace(":campaignId", encodeURIComponent(campaignId));
export const worldUrl = (campaignId: string, id?: string, table = false) =>
  (table ? "/table/world" : "/manage/world") + (id ? "/" + encodeURIComponent(id) : "") + "?campaign=" + encodeURIComponent(campaignId);
export const entityImageUrl = (campaignId: string, assetId: string) =>
  API_BASE + ROUTES.assets.replace(":campaignId", encodeURIComponent(campaignId)) + "/" + encodeURIComponent(assetId);

/** Light rows for lists and pickers (EntityIndexEntry), up to 1000 per page. */
export const entityIndexPath = (campaignId: string, filters?: Record<string, string>) =>
  entitiesPath(campaignId) + "?" + new URLSearchParams({ view: "index", limit: "1000", ...filters });

export const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
export const sortedByName = <T extends { name: string }>(items: readonly T[]) => [...items].sort(byName);
export const conflict = (error: unknown) => error instanceof ApiRequestError && error.code === "version_conflict";
export function errorText(error: unknown) {
  if (conflict(error)) return t("world.conflict");
  if (error instanceof ApiRequestError && error.code === "exhausted") return t("world.exhausted");
  if (error instanceof ApiRequestError && error.status < 500) return error.message;
  return t("world.error");
}

export function save<T>(path: string, body: object, updating = false) {
  return api<T>(path, { method: updating ? "PUT" : "POST", body: JSON.stringify(body) });
}

// The shared API helper sends Content-Type: application/json even without a body.
export function remove<T>(path: string, version: number) {
  return api<T>(path + "?version=" + version, { method: "DELETE", body: "{}" });
}

export async function listAll<T>(path: string, signal: AbortSignal) {
  const items: T[] = [];
  const [base, query] = path.split("?");
  const params = new URLSearchParams(query);
  if (!params.has("limit")) params.set("limit", "200");
  let cursor: string | null = null;
  do {
    if (cursor) params.set("cursor", cursor);
    const page: Page<T> = await api(base + "?" + params, { signal });
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

export function useRequest<T>(path: string | null, revision = 0, paged = false, delay = 0, keepPrevious = false) {
  const [result, setResult] = useState<{ path: string; revision: number; data?: T; error?: string }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const request = paged ? listAll(path, controller.signal) : api<T>(path, { signal: controller.signal });
      request.then(data => {
        if (!controller.signal.aborted) setResult({ path, revision, data: data as T });
      }, error => {
        if (!controller.signal.aborted) setResult({ path, revision, error: errorText(error) });
      });
    }, delay);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [path, revision, paged, delay]);
  return path && result?.path === path && (keepPrevious || result.revision === revision) ? result : undefined;
}
