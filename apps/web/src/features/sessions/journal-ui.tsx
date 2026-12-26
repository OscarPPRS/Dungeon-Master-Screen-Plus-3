import { Fragment, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { splitMentions, type Entity } from "@dmsp/shared";
import type { SyncTable } from "../../sync/index.js";
import { useSavedCampaign } from "../../table-mode/campaign-data.js";
import { worldUrl, useRequest } from "../world/requests.js";

/**
 * Online list with the prepared campaign copy as the fallback, so Table pages keep working without the server.
 * `filter` narrows the cached records the same way the online path does.
 */
export function useCampaignList<T>(campaignId: string, table: SyncTable, path: string | null, paged = true,
  filter: (record: T) => boolean = () => true) {
  const online = useRequest<T[]>(path, 0, paged, 0, true);
  const cached = useSavedCampaign(online?.error ? campaignId : null);
  if (online?.data) return { data: online.data };
  if (!online) return { loading: true as const };
  const rows = Object.values(cached?.records ?? {}).filter(item => item.table === table && item.record.deletedAt === null)
    .map(item => item.record as unknown as T).filter(filter);
  return cached ? { data: rows, offline: true as const } : { error: online.error };
}

export function useEntities(campaignId: string, path: string, type?: Entity["type"]) {
  return useCampaignList<Entity>(campaignId, "entities", path + (type ? "?type=" + type : ""), true,
    entity => !type || entity.type === type);
}

/** Plain text with mentions shown as their label; campaign entities become links. */
export function MentionText({ text, campaignId, table }: { text: string; campaignId: string; table?: boolean }) {
  return <>{splitMentions(text).map((part, index) => typeof part === "string" ? <Fragment key={index}>{part}</Fragment>
    : part.target.kind === "entity"
      ? <Link key={index} className="journal-mention" to={worldUrl(campaignId, part.target.id, table)}>{part.label}</Link>
      : <Fragment key={index}>{part.label}</Fragment>)}</>;
}

/** Text with the given [start, end) ranges wrapped in <mark>. */
export function Highlight({ text, ranges }: { text: string; ranges: [number, number][] }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const [from, to] of ranges) {
    parts.push(text.slice(last, from), <mark key={from}>{text.slice(from, to)}</mark>);
    last = to;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}
