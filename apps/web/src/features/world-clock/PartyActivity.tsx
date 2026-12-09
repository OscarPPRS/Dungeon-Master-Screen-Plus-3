import type { CampaignMap, MapMarker } from "@dmsp/shared";
import { useState } from "react";
import { getLanguage, t } from "../../core/i18n.js";
import { Button, useConfirm } from "../../core/ui/index.js";
import { freshRecord, listAll, paths, save as saveMap } from "../map/requests.js";
import { EntityPicker } from "../world/EntityPicker.js";
import { MutationError, RequestStatus, useMutation } from "../world/controls.js";
import { save, useRequest } from "../world/requests.js";
import { worldClockPath } from "./History.js";
import type { Activity } from "./PartyActions.js";

type Clock = { id: string; entityId: string; version: number; name: string; filled: number; segments: number };

export default function PartyActivity({ activity, campaignId, sessionId, disabled, changed, close }: {
  activity: Activity; campaignId: string; sessionId: string; disabled?: boolean; changed: () => void; close: () => void;
}) {
  const base = worldClockPath(campaignId);
  const [revision, setRevision] = useState(0);
  const calendar = useRequest<{ version: number; months: unknown[] | null; currentDate: string | null }>(base + "/calendar", revision);
  const clocks = useRequest<Clock[]>(base + "/clocks", revision, true);
  const [chosen, setChosen] = useState<string[]>([]);
  const [originId, setOrigin] = useState<string | null>(null);
  const [destinationId, setDestination] = useState<string | null>(null);
  const [duration, setDuration] = useState<number | "">(activity === "longRest" ? 8 : 1);
  const [unit, setUnit] = useState<"hour" | "day">("hour");
  const [pace, setPace] = useState("");
  const [note, setNote] = useState("");
  const [mapPending, setMapPending] = useState(false);
  const [confirmDialog, confirm] = useConfirm();
  const mutation = useMutation();
  const travel = activity === "travel";
  const config = calendar?.data;
  const minutes = Math.round(Number(duration) * (unit === "day" ? 1440 : 60));

  async function finishMap() {
    if (destinationId) await moveParty(campaignId, originId, destinationId);
    close();
    changed();
  }

  return <>
    {confirmDialog}
    {mapPending ? <div className="world-stack" role="status">
      <p>{t("activity.mapPending")}</p>
      <div className="world-row">
        <Button disabled={mutation.busy} onClick={() => void mutation.run(finishMap)}>{t("activity.retryMap")}</Button>
        <Button disabled={mutation.busy} onClick={() => { close(); changed(); }}>{t("world.cancel")}</Button>
      </div>
    </div> : <form className="world-stack" onSubmit={async event => {
      event.preventDefault();
      if (!config?.months || !minutes || disabled || mutation.busy) return;
      if (!await confirm({ title: t("activity.confirm"), message: t("activity.confirmDetail") })) return;
      void mutation.run(async () => {
        await save(base + "/calendar/activity", {
          activity, sessionId, version: config.version, language: getLanguage(), unit, minutes, note,
          ...(travel && { originId, destinationId, pace }),
          clocks: (clocks?.data ?? []).filter(clock => chosen.includes(clock.id)).map(({ id, version }) => ({ id, version })),
        });
        if (travel) {
          setMapPending(true);
          await finishMap();
        } else {
          close();
          changed();
        }
      });
    }}>
      <RequestStatus result={calendar} />
      {config && <p>{config.months ? config.currentDate : t("activity.configureFirst")}</p>}
      <fieldset className="world-plain world-stack" disabled={disabled || mutation.busy}>
        {travel && <div className="world-fields">
          <div className="world-field"><span>{t("activity.origin")}</span>
            <EntityPicker label={t("activity.origin")} campaignId={campaignId} types={["location"]} value={originId} onChange={setOrigin} />
          </div>
          <div className="world-field"><span>{t("activity.destination")}</span>
            <EntityPicker label={t("activity.destination")} campaignId={campaignId} types={["location"]}
              value={destinationId} onChange={setDestination} excludeId={originId ?? undefined} />
          </div>
        </div>}
        {travel && <p className="world-muted">{t("activity.durationHint")}</p>}
        <div className="world-row">
          <label className="world-field">{t("activity.duration")}
            <input type="number" required min={0.25} step={0.25} max={unit === "day" ? 1000000 : 24000000}
              value={duration} onChange={event => setDuration(event.target.value ? Number(event.target.value) : "")} />
          </label>
          <label className="world-field">{t("activity.unit")}
            <select value={unit} onChange={event => setUnit(event.target.value === "day" ? "day" : "hour")}>
              <option value="hour">{t("activity.hours")}</option><option value="day">{t("clock.days")}</option>
            </select>
          </label>
          {travel && <label className="world-field">{t("activity.pace")}
            <input maxLength={120} value={pace} onChange={event => setPace(event.target.value)} />
          </label>}
        </div>
        <label className="world-field">{t("activity.note")}
          <textarea maxLength={1000} value={note} onChange={event => setNote(event.target.value)} />
        </label>
        <RequestStatus result={clocks} />
        {clocks?.data && clocks.data.some(clock => clock.filled < clock.segments) && <fieldset className="world-stack">
          <legend>{t("activity.advanceClocks")}</legend>
          {clocks.data.filter(clock => clock.filled < clock.segments).map(clock => <label key={clock.id} className="world-row">
            <input type="checkbox" checked={chosen.includes(clock.id)} onChange={event =>
              setChosen(event.target.checked ? [...chosen, clock.id] : chosen.filter(id => id !== clock.id))} />
            {clock.name} ({clock.filled}/{clock.segments})
          </label>)}
        </fieldset>}
        <div className="world-row">
          <Button type="submit" variant="primary" disabled={!config?.months || !clocks?.data ||
            (travel && (!originId || !destinationId || originId === destinationId))}>{t(`activity.${activity}`)}</Button>
          <Button onClick={close}>{t("world.cancel")}</Button>
        </div>
      </fieldset>
    </form>}
    <MutationError error={mutation.error} reload={() => setRevision(value => value + 1)} />
  </>;
}

async function moveParty(campaignId: string, originId: string | null, destinationId: string) {
  const root = paths(campaignId).maps;
  const maps = (await listAll<CampaignMap>(root)).sort((a, b) => a.sort - b.sort);
  const candidates = await Promise.all(maps.map(async map => {
    const path = root + "/" + map.id + "/markers";
    const markers = await listAll<MapMarker>(path);
    const destination = markers.find(marker => marker.kind === "entity" && marker.entityId === destinationId && !marker.hidden);
    const origin = markers.some(marker => marker.entityId === originId && !marker.hidden);
    const party = markers.find(marker => marker.kind === "party" && !marker.hidden);
    return { map, path, destination, origin, party };
  }));
  const reachable = candidates.filter(candidate => candidate.destination)
    .sort((a, b) => Number(!!b.party) - Number(!!a.party) || Number(b.origin) - Number(a.origin))[0];
  if (!reachable?.destination) return;
  const { destination, map, party, path } = reachable;
  const position = { x: destination.x, y: destination.y, mapVersionId: destination.mapVersionId ?? party?.mapVersionId ?? null };
  if (party) {
    await saveMap(path + "/" + party.id, "PUT", { ...party, ...position });
  } else {
    await saveMap<MapMarker>(path, "POST", {
      ...freshRecord(), ...position, campaignId, mapId: map.id, kind: "party",
      label: t("activity.party"), entityId: null, icon: "", childMapId: null, hidden: false,
    });
  }
}
