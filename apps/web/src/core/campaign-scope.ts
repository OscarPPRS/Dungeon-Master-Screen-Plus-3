import { createContext, useContext, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ROUTES, isUuid, type Campaign } from "@dmsp/shared";
import { campaignKey, campaignsChanged, sortedByName, useRequest } from "../features/world/requests.js";
import { useSavedRecord } from "../sync/use-hub.js";
import { useSavedCampaigns } from "../table-mode/saved-campaigns.js";

function parseCampaignRecord(value: unknown): Campaign | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  if (!isUuid(record.id) || typeof record.name !== "string" || !record.name) return undefined;
  if (typeof record.createdAt !== "string" || typeof record.updatedAt !== "string") return undefined;
  if (typeof record.version !== "number" || !Number.isInteger(record.version) || record.version < 0) return undefined;
  if (record.deletedAt !== null && typeof record.deletedAt !== "string") return undefined;
  const description = typeof record.description === "string" ? record.description : "";
  const currentDate = record.currentDate === null || typeof record.currentDate === "string" ? record.currentDate : null;
  return {
    id: record.id,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    version: record.version,
    deletedAt: record.deletedAt,
    name: record.name,
    description,
    currentDate,
  };
}

export type ShellMode = "manage" | "table";

export function scopedLink(pathname: string, scope: { campaignId: string | null; sessionId: string | null }, extra?: Record<string, string>) {
  const params = new URLSearchParams(extra);
  if (scope.campaignId) params.set("campaign", scope.campaignId);
  if (scope.campaignId && scope.sessionId) params.set("session", scope.sessionId);
  const search = params.toString();
  return { pathname, search: search ? "?" + search : "" };
}

export function useCampaignScope(table: boolean) {
  const [params] = useSearchParams();
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const changed = () => refresh(previous => previous + 1);
    window.addEventListener(campaignsChanged, changed);
    // Other tabs also store view preferences and unsaved sessions; only the selection (or a full clear) matters here.
    const stored = (event: StorageEvent) => {
      if (event.key === null || event.key === campaignKey) changed();
    };
    window.addEventListener("storage", stored);
    window.addEventListener("online", changed);
    return () => {
      window.removeEventListener(campaignsChanged, changed);
      window.removeEventListener("storage", stored);
      window.removeEventListener("online", changed);
    };
  }, []);
  const campaignId = params.get("campaign")?.trim() || localStorage.getItem(campaignKey);
  const sessionId = params.get("session");
  const request = useRequest<Campaign[]>(ROUTES.campaigns, revision, true, 0, true);
  const cached = parseCampaignRecord(useSavedRecord(table ? campaignId : null, "campaigns", campaignId));
  const saved = useSavedCampaigns(table && Boolean(request?.error));
  const campaigns = sortedByName(request?.data ?? saved?.flatMap(record => parseCampaignRecord(record) ?? []) ?? (cached ? [cached] : []));
  return {
    campaignId,
    sessionId,
    campaigns,
    campaign: campaigns.find(entry => entry.id === campaignId),
    loading: !request || Boolean(table && request.error && !saved && !cached),
    failed: Boolean(request?.error),
    /** The campaign list request itself, for pages that show its state. */
    request,
  };
}

export const CampaignScope = createContext<ReturnType<typeof useCampaignScope> | null>(null);

export function useCurrentCampaign() {
  const scope = useContext(CampaignScope);
  if (!scope) throw new Error("CampaignScope is required");
  return scope;
}
