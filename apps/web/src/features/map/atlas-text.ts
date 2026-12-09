import { t } from "../../core/i18n.js";

type AtlasText = "manageMaps" | "manageVersion" | "editMarker" | "places" | "backToEntry" | "backToMap";

export function atlasText(key: AtlasText, name = ""): string {
  return t(`atlas.${key}`).replace("{name}", () => name);
}

export function markerName(marker: { label: string; kind: "entity" | "party" | "note" }, entityName?: string) {
  return marker.label || entityName || (marker.kind === "note" ? t("map.untitled") : t(`map.kind.${marker.kind}`));
}
