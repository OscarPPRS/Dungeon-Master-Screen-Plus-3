import type { CampaignMap, MapMarker } from "@dmsp/shared";
import { api, ApiRequestError } from "../../core/api.js";
import { t } from "../../core/i18n.js";
import { freshRecord, listAll, paths, save as saveMap } from "../map/requests.js";

export type PartyMapMove = { previous: MapMarker | null; destination: MapMarker };

export async function planPartyMove(campaignId: string, originId: string | null, destinationId: string): Promise<PartyMapMove | undefined> {
  const root = paths(campaignId).maps;
  const maps = (await listAll<CampaignMap>(root)).sort((a, b) => a.sort - b.sort);
  const candidates = await Promise.all(maps.map(async map => {
    const path = root + "/" + map.id + "/markers";
    const markers = await listAll<MapMarker>(path);
    const destination = markers.find(marker => marker.kind === "entity" && marker.entityId === destinationId);
    const origin = markers.some(marker => marker.entityId === originId && !marker.hidden);
    const party = markers.find(marker => marker.kind === "party" && !marker.hidden);
    return { map, destination, origin, party };
  }));
  const reachable = candidates.filter(candidate => candidate.destination)
    .sort((a, b) => Number(!!b.party) - Number(!!a.party) || Number(b.origin) - Number(a.origin))[0];
  if (!reachable?.destination) return;
  const { destination, map, party } = reachable;
  const position = { x: destination.x, y: destination.y, mapVersionId: destination.mapVersionId ?? party?.mapVersionId ?? null };
  if (party) {
    if (party.x === position.x && party.y === position.y && party.mapVersionId === position.mapVersionId) return;
    return { previous: party, destination: { ...party, ...position } };
  }
  return {
    previous: null,
    destination: {
      ...freshRecord(), ...position, campaignId, mapId: map.id, kind: "party",
      label: t("activity.party"), entityId: null, icon: "", childMapId: null, hidden: false,
    },
  };
}

function markerPath(marker: MapMarker) {
  return paths(marker.campaignId).maps + "/" + marker.mapId + "/markers";
}

async function currentMarker(marker: MapMarker) {
  try {
    return await api<MapMarker>(markerPath(marker) + "/" + marker.id);
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 404) return undefined;
    throw error;
  }
}

function samePosition(a: MapMarker, b: MapMarker) {
  return a.x === b.x && a.y === b.y && a.mapVersionId === b.mapVersionId;
}

export async function applyPartyMove({ previous, destination }: PartyMapMove) {
  const marker = await currentMarker(destination);
  if (marker && samePosition(marker, destination)) return;
  const path = markerPath(destination);
  if (previous) await saveMap(path + "/" + destination.id, "PUT", destination);
  else await saveMap(path, "POST", destination);
}

export async function undoPartyMove({ previous, destination }: PartyMapMove) {
  const current = await currentMarker(destination);
  if (!current) return !previous;
  if (previous && samePosition(current, previous)) return true;
  const version = previous ? previous.version + 1 : 0;
  if (!samePosition(current, destination) || current.version !== version) return false;
  const path = markerPath(destination) + "/" + destination.id;
  if (previous) await saveMap(path, "PUT", { ...previous, version });
  else await api(path, { method: "DELETE", body: JSON.stringify({ version }) });
  return true;
}
