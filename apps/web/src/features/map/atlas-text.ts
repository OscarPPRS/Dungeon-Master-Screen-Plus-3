import { t } from "../../core/i18n.js";

type AtlasText = "manageMaps" | "manageVersion" | "editMarker" | "places" | "backToEntry" | "backToMap";

export function atlasText(key: AtlasText, name = ""): string {
  return t(`atlas.${key}`).replace("{name}", () => name);
}

export function markerName(marker: { label: string; kind: "entity" | "party" | "note" }) {
  return marker.label || t(`map.kind.${marker.kind}`);
}
