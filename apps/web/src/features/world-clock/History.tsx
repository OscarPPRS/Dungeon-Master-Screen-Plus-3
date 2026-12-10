import { useState } from "react";
import { ROUTES, type Page } from "@dmsp/shared";
import { Icon, Button, useConfirm, useToast } from "../../core/ui/index.js";
import { getLanguage, t } from "../../core/i18n.js";
import { MutationError, RequestStatus, useMutation } from "../world/controls.js";
import { save, useRequest } from "../world/requests.js";
import type { PartyMapMove } from "./party-map.js";

export const worldClockPath = (campaignId: string) => ROUTES.world.replace(":campaignId", encodeURIComponent(campaignId));

type Snapshot = { name: string; filled: number; segments: number };
type EventBase = { id: string; createdAt: string; worldDate: string | null };
type WorldEvent = EventBase & (
  | { kind: "date_set" | "calendar_configured" | "date_advanced" | "party_activity_undone" | "dates_reached"; detail: { before: string | null; after: string | null } }
  | { kind: "party_activity"; detail: { before: string | null; after: string | null; undo?: object } }
  | { kind: "clock_created" | "clock_adjusted" | "clock_archived"; detail: { before: Snapshot | null; after: Snapshot | null } }
);

function describe(value: string | Snapshot | null) {
  if (typeof value === "string") return value;
  return value ? `${value.name} (${value.filled}/${value.segments})` : t("world.none");
}

export function History({ path, revision, onUndo }: { path: string; revision: number; onUndo?: () => void }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t("clock.history")}</summary>
    {open && <HistoryPage key={revision} path={path} onUndo={onUndo} />}
  </details>;
}

function HistoryPage({ path, cursor, onUndo }: { path: string; cursor?: string; onUndo?: () => void }) {
  const [older, setOlder] = useState(false);
  const query = new URLSearchParams({ limit: "20", ...(cursor && { cursor }) });
  const result = useRequest<Page<WorldEvent>>(path + "/events?" + query);
  const page = result?.data;
  return <>
    <RequestStatus result={result} />
    {page && (page.items.length ? <ul className="world-timeline">
      {page.items.map((event, index) => <li key={event.id}>
        <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString()}</time>
        {" · "}{t(`clock.${event.kind}`)}{" · "}
        {describe(event.detail.before)}{" → "}{describe(event.detail.after)}
        {index === 0 && onUndo && event.kind === "party_activity" && event.detail.undo &&
          <ActivityUndo path={path + "/events/" + event.id + "/undo"} onUndo={onUndo} />}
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

function ActivityUndo({ path, onUndo }: { path: string; onUndo: () => void }) {
  const [dialog, confirm] = useConfirm();
  const toast = useToast();
  const mutation = useMutation();
  const [map, setMap] = useState<PartyMapMove>();
  const [mapError, setMapError] = useState<string>();

  async function restoreMarker(move: PartyMapMove) {
    try {
      const { undoPartyMove } = await import("./party-map.js");
      if (!await undoPartyMove(move)) toast.info(t("activity.mapChanged"));
      onUndo();
    } catch {
      setMapError(t("activity.mapUndoPending"));
    }
  }

  return <div className="world-row">
    {dialog}
    {map ? <>
      {mapError && <p role="alert">{mapError}</p>}
      <Button disabled={mutation.busy} onClick={() => void mutation.run(() => restoreMarker(map))}>{t("activity.retryMap")}</Button>
      <Button disabled={mutation.busy} onClick={onUndo}>{t("world.cancel")}</Button>
    </> : <Button disabled={mutation.busy} onClick={async () => {
      if (!await confirm({ title: t("activity.undo") })) return;
      void mutation.run(async () => {
        const result = await save<{ map?: PartyMapMove }>(path, {});
        if (!result.map) onUndo();
        else {
          setMap(result.map);
          await restoreMarker(result.map);
        }
      });
    }}>{t("activity.undo")}</Button>}
    <MutationError error={mutation.error} reload={onUndo} />
  </div>;
}
