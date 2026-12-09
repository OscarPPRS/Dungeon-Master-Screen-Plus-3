import { useState } from "react";
import { ROUTES, type Page } from "@dmsp/shared";
import { Icon, Button } from "../../core/ui/index.js";
import { getLanguage, t } from "../../core/i18n.js";
import { RequestStatus } from "../world/controls.js";
import { useRequest } from "../world/requests.js";

export const worldClockPath = (campaignId: string) => ROUTES.world.replace(":campaignId", encodeURIComponent(campaignId));

type Snapshot = { name: string; filled: number; segments: number };
type EventBase = { id: string; createdAt: string; worldDate: string | null };
type WorldEvent = EventBase & (
  | { kind: "date_set" | "calendar_configured" | "date_advanced" | "party_activity"; detail: { before: string | null; after: string | null } }
  | { kind: "clock_created" | "clock_adjusted" | "clock_archived"; detail: { before: Snapshot | null; after: Snapshot | null } }
);

function describe(value: string | Snapshot | null) {
  if (typeof value === "string") return value;
  return value ? `${value.name} (${value.filled}/${value.segments})` : t("world.none");
}

export function History({ path, revision }: { path: string; revision: number }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t("clock.history")}</summary>
    {open && <HistoryPage key={revision} path={path} />}
  </details>;
}

function HistoryPage({ path, cursor }: { path: string; cursor?: string }) {
  const [older, setOlder] = useState(false);
  const query = new URLSearchParams({ limit: "20", ...(cursor && { cursor }) });
  const result = useRequest<Page<WorldEvent>>(path + "/events?" + query);
  const page = result?.data;
  return <>
    <RequestStatus result={result} />
    {page && (page.items.length ? <ul className="world-timeline">
      {page.items.map(event => <li key={event.id}>
        <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString()}</time>
        {" · "}{t(`clock.${event.kind}`)}{" · "}
        {describe(event.detail.before)}{" → "}{describe(event.detail.after)}
        {event.kind.startsWith("clock_") && event.worldDate && <>{" · "}{event.worldDate}</>}
      </li>)}
    </ul> : <p>{t("clock.noHistory")}</p>)}
    {page?.nextCursor && (older ? <HistoryPage path={path} cursor={page.nextCursor} />
      : <Button onClick={() => setOlder(true)}>{t("clock.more")}</Button>)}
  </>;
}


function relativeTime(timestamp: string) {
  const seconds = (Date.parse(timestamp) - Date.now()) / 1000;
  const formatter = new Intl.RelativeTimeFormat(getLanguage(), { numeric: "auto" });
  if (Math.abs(seconds) >= 86400) return formatter.format(Math.round(seconds / 86400), "day");
  if (Math.abs(seconds) >= 3600) return formatter.format(Math.round(seconds / 3600), "hour");
  return formatter.format(Math.round(seconds / 60), "minute");
}
