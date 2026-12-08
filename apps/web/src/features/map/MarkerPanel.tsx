import { useState } from "react";
import type { CampaignMap, MapMarker, MapVersion } from "@dmsp/shared";
import { Link } from "react-router-dom";
import { t } from "../../core/i18n.js";
import { EntityPicker } from "../world/EntityPicker.js";
import { worldUrl } from "../world/requests.js";

interface Props {
  marker: MapMarker;
  maps: CampaignMap[];
  versions: MapVersion[];
  table: boolean;
  busy: boolean;
  close: () => void;
  save: (marker: MapMarker) => void;
  remove: () => void;
  openMap: (id: string) => void;
  openEntity: () => void;
}

export function MarkerPanel({ marker, maps, versions, table, busy, close, save, remove, openMap, openEntity }: Props) {
  const [draft, setDraft] = useState(marker);
  const [confirmDelete, setConfirmDelete] = useState(false);
  return (
    <section className="map-panel" aria-label={t("map.marker")}>
      <div className="map-row">
        <strong>{marker.label || t(`map.kind.${marker.kind}`)}</strong>
        <button type="button" onClick={close}>{t("map.close")}</button>
        {marker.childMapId && <button type="button" onClick={() => openMap(marker.childMapId!)}>{t("map.openChild")}</button>}
        {marker.entityId && (table
          ? <button type="button" onClick={openEntity}>{t("map.viewEntity")}</button>
          : <>
            <Link to={worldUrl(marker.campaignId, marker.entityId)} target="_blank" rel="noopener">{t("map.openEntity")}</Link>
            <button type="button" onClick={openEntity}>{t("map.previewEntity")}</button>
          </>)}
      </div>
      {!table && (
        <form onSubmit={event => { event.preventDefault(); save(draft); }}>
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
              <span>{t("map.linkedEntry")}</span>
              <EntityPicker campaignId={marker.campaignId} value={draft.entityId} label={t("map.linkedEntry")}
                onChange={entityId => setDraft(previous => ({ ...previous, entityId }))} />
            </div>
            <label>{t("map.child")}
              <select value={draft.childMapId ?? ""} onChange={event => setDraft({ ...draft, childMapId: event.target.value || null })}>
                <option value="">{t("map.none")}</option>
                {maps.filter(map => map.id !== marker.mapId).map(map => <option key={map.id} value={map.id}>{map.name}</option>)}
              </select>
            </label>
            <label>{t("map.markerVersions")}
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
              {t("map.hidden")}
            </label>
            <button type="submit">{t("map.save")}</button>
            {confirmDelete ? (
              <>
                <button type="button" onClick={remove}>{t("map.confirmDelete")}</button>
                <button type="button" onClick={() => setConfirmDelete(false)}>{t("map.cancel")}</button>
              </>
            ) : <button type="button" onClick={() => setConfirmDelete(true)}>{t("map.deleteMarker")}</button>}
          </fieldset>
        </form>
      )}
    </section>
  );
}
