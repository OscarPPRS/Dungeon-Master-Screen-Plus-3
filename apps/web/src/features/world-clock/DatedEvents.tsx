import { Link } from "react-router-dom";
import type { DatedEvent } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { useToast } from "../../core/ui/index.js";
import { useRequest, worldUrl } from "../world/requests.js";
import { worldClockPath } from "./History.js";

export type ReachedDate = { entityId: string; entityName: string; kind: DatedEvent["kind"]; label: string; date: string };
type Row = DatedEvent & { entityId: string; entityName: string; entityType: string; ordinal: number; dateLabel: string };

export function reachedMessage(items: ReachedDate[]) {
  return t("dates.reached") + " " + items.map(item =>
    `${t(`dates.kind.${item.kind}`)}${item.label ? " — " + item.label : ""} · ${item.entityName} (${item.date})`).join("; ");
}

/** Announce dated entity events that an advance of time reached or passed (the server lists each once). */
export function useReachedToast() {
  const toast = useToast();
  return (items?: ReachedDate[]) => {
    if (items?.length) toast.info(reachedMessage(items), { duration: 10000 });
  };
}

/** Upcoming and recent dated events of the campaign's NPCs, factions, locations and threats. */
export function DatedEvents({ campaignId, revision, table }: { campaignId: string; revision: number; table?: boolean }) {
  const result = useRequest<{ today: number | null; items: Row[] }>(worldClockPath(campaignId) + "/calendar/dates", revision);
  const data = result?.data;
  if (!data?.items.length) return null;
  const today = data.today ?? -Infinity;
  const upcoming = data.items.filter(row => row.ordinal > today).slice(0, 8);
  const past = data.items.filter(row => row.ordinal <= today).slice(-3).reverse();
  const row = (item: Row) => <li key={item.entityId + item.id}>
    <strong>{item.dateLabel}</strong>{" · "}{t(`dates.kind.${item.kind}`)}{item.label && " — " + item.label}{" · "}
    <Link to={worldUrl(campaignId, item.entityId, table)}>{item.entityName}</Link>
  </li>;
  return <section className="world-stack" aria-label={t("dates.title")}>
    <h4>{t("dates.upcoming")}</h4>
    {upcoming.length ? <ul className="world-dates">{upcoming.map(row)}</ul> : <p className="world-muted">{t("dates.none")}</p>}
    {past.length > 0 && <>
      <h4>{t("dates.past")}</h4>
      <ul className="world-dates world-muted">{past.map(row)}</ul>
    </>}
  </section>;
}
