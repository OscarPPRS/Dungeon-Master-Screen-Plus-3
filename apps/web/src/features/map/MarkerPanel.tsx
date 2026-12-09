import { useState } from "react";
import type { CampaignMap, MapMarker, MapVersion } from "@dmsp/shared";
import { Link } from "react-router-dom";
import { t } from "../../core/i18n.js";
import { EntityPicker } from "../world/EntityPicker.js";
import { worldUrl } from "../world/requests.js";
import { Badge, Button, Icon, IconButton, useConfirm } from "../../core/ui/index.js";
import { atlasText } from "./atlas-text.js";

interface Props {
  marker: MapMarker;
  maps: CampaignMap[];
  versions: MapVersion[];
  table: boolean;
  busy: boolean;
  save: (marker: MapMarker) => void;
  remove: () => void;
  openMap: (id: string) => void;
}

export function MarkerPanel({ marker, maps, versions, table, busy, save, remove, openMap }: Props) {
  const [draft, setDraft] = useState(marker);
  const [editing, setEditing] = useState(false);
  const [confirmDialog, confirm] = useConfirm();
  if (table && !marker.childMapId) return null;
  async function askRemove() {
    if (await confirm({ title: t("map.deleteMarker"), message: t("map.confirmDelete"), tone: "danger" })) remove();
  }
  return (
    <section className="map-panel" aria-label={t("map.marker")}>
      {confirmDialog}
      <div className="map-row atlas-actions">
        {marker.childMapId && <Button icon="layers" variant="primary" onClick={() => openMap(marker.childMapId!)}>{t("map.openChild")}</Button>}
        {!table && marker.entityId &&
          <Link to={worldUrl(marker.campaignId, marker.entityId)} target="_blank" rel="noopener" className="ui-button ui-secondary"><Icon name="external" />{t("map.openEntry")}</Link>}
        {!table && <span className="atlas-action-end">
          <IconButton icon="edit" label={atlasText("editMarker")} pressed={editing} aria-controls="atlas-marker-form"
            onClick={() => setEditing(!editing)} />
          <IconButton icon="delete" label={t("map.deleteMarker")} disabled={busy} onClick={() => void askRemove()} />
        </span>}
      </div>
      {!table && marker.mapVersionId && <Badge>{t("map.versionOnly")}</Badge>}
      {!table && editing && (
        <div className="atlas-management anim-fade">
          <form id="atlas-marker-form" aria-label={atlasText("editMarker")} onSubmit={event => { event.preventDefault(); save(draft); }}>
            <fieldset className="map-row map-fields" disabled={busy}>
              <label>{t("map.label")}
                <input value={draft.label} onChange={event => setDraft({ ...draft, label: event.target.value })} />
              </label>
              <label>{t("map.icon")}
                <input value={draft.icon} onChange={event => setDraft({ ...draft, icon: event.target.value })} />
              </label>
              <label>{t("map.kind")}
                <select value={draft.kind} onChange={event => setDraft({ ...draft, kind: event.target.value as MapMarker["kind"] })}>
                  {(["entity", "party", "note"] as const).map(kind => <option key={kind} value={kind}>{t(`map.kind.${kind}`)}</option>)}
                </select>
              </label>
              <div className="map-linked-entry">
                <span>{t("map.linkedEntryShort")}</span>
                <EntityPicker campaignId={marker.campaignId} value={draft.entityId} label={t("map.linkedEntryShort")}
                  onChange={entityId => setDraft(previous => ({ ...previous, entityId, kind: entityId ? "entity" : previous.kind === "entity" ? "note" : previous.kind }))} />
              </div>
              <label>{t("map.child")}
                <select value={draft.childMapId ?? ""} onChange={event => setDraft({ ...draft, childMapId: event.target.value || null })}>
                  <option value="">{t("map.none")}</option>
                  {maps.filter(map => map.id !== marker.mapId).map(map => <option key={map.id} value={map.id}>{map.name}</option>)}
                </select>
              </label>
              <label>{t("map.visibleIn")}
                <select value={draft.mapVersionId ?? ""} onChange={event => {
                  const mapVersionId = event.target.value || null;
                  setDraft(previous => ({ ...previous, mapVersionId }));
                }}>
                  <option value="">{t("map.allVersions")}</option>
                  {versions.map(version => <option key={version.id} value={version.id}>{version.name}</option>)}
                </select>
              </label>
              <label className="map-check">
                <input type="checkbox" checked={draft.hidden} onChange={event => setDraft({ ...draft, hidden: event.target.checked })} />
                {t("map.hidePlayers")}
              </label>
              <Button type="submit" variant="primary" icon="save">{t("map.save")}</Button>
            </fieldset>
          </form>
        </div>
      )}
    </section>
  );
}
