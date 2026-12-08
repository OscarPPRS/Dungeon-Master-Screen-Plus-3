import { t } from "../../core/i18n.js";

const messages = {
  manageMaps: "Manage maps",
  manageVersion: "Manage image and markers",
  editMarker: "Edit marker",
  places: "Map markers",
  backToEntry: "Back to {name}",
  backToMap: "Back to map",
} as const;

// Feature strings to register with the shared translation catalog.
export function atlasText(key: keyof typeof messages, name = ""): string {
  return messages[key].replace("{name}", () => name);
}

export function markerName(marker: { label: string; kind: "entity" | "party" | "note" }) {
  return marker.label || t(`map.kind.${marker.kind}`);
}
