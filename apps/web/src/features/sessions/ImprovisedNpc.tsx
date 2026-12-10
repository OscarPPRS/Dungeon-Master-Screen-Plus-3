import { useState } from "react";
import { formatMention } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { Button } from "../../core/ui/index.js";
import { newSessionId, type ImprovisedNpc } from "../../sync/index.js";
import { entitiesPath, sortedByName } from "../world/requests.js";
import { useEntities } from "./journal-ui.js";

/** The journal line for an improvised NPC: mention, one line, optional place. */
export function improvisedLine(npc: ImprovisedNpc, location?: { id: string; name: string }) {
  return [formatMention(npc.name, { kind: "entity", id: npc.id }), npc.line.trim(),
    location && formatMention(location.name, { kind: "entity", id: location.id })].filter(Boolean).join(" · ");
}

/**
 * Name + one line (+ place) for an NPC made up at the table. Saved through the session, so it also works offline:
 * the server creates the NPC entry when the session reaches it.
 */
export default function ImprovisedNpcForm({ campaignId, onSave, onCancel }: {
  campaignId: string; onSave: (npc: ImprovisedNpc, journal: string) => void; onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [line, setLine] = useState("");
  const [locationId, setLocationId] = useState("");
  const locations = useEntities(campaignId, entitiesPath(campaignId), "location");
  const places = sortedByName(locations.data ?? []);
  return <form className="world-stack improvised-npc" onSubmit={event => {
    event.preventDefault();
    if (!name.trim()) return;
    const place = places.find(entry => entry.id === locationId);
    const npc: ImprovisedNpc = { id: newSessionId(), at: new Date().toISOString(), name: name.trim().replace(/[[\]]/g, ""),
      line: line.trim(), locationId: place?.id ?? null };
    onSave(npc, improvisedLine(npc, place));
  }}>
    <h3>{t("npc.improvised")}</h3>
    <div className="world-fields">
      <label className="world-field">{t("world.field.name")}
        <input required autoFocus maxLength={120} value={name} onChange={event => setName(event.target.value)} />
      </label>
      <label className="world-field">{t("npc.line")}
        <input maxLength={500} value={line} placeholder={t("npc.linePlaceholder")} onChange={event => setLine(event.target.value)} />
      </label>
      <label className="world-field">{t("npc.location")}
        <select value={locationId} onChange={event => setLocationId(event.target.value)}>
          <option value="">{t("loot.unspecified")}</option>
          {places.map(place => <option key={place.id} value={place.id}>{place.name}</option>)}
        </select>
      </label>
    </div>
    <div className="world-row">
      <Button type="submit" variant="primary" icon="user" disabled={!name.trim()}>{t("npc.save")}</Button>
      <Button onClick={onCancel}>{t("world.cancel")}</Button>
    </div>
  </form>;
}
