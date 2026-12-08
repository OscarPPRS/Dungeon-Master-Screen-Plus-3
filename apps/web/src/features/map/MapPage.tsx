import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { API_BASE, type CampaignMap, type MapMarker, type MapVersion } from "@dmsp/shared";
import { api, ApiRequestError } from "../../core/api.js";
import { t } from "../../core/i18n.js";
import { MapCanvas } from "./MapCanvas.js";
import { MarkerPanel } from "./MarkerPanel.js";
import { errorText, freshRecord, listAll, paths, save, uploadAsset } from "./requests.js";
import "./map.css";

const bySort = (a: CampaignMap | MapVersion, b: CampaignMap | MapVersion) => a.sort - b.sort || a.name.localeCompare(b.name);
type EntityPreview = { name: string; summary: string; body: string };

export default function MapPage({ table = false }: { table?: boolean }) {
  const [query] = useSearchParams();
  const fromUrl = query.get("campaign")?.trim();
  const campaignId = fromUrl || localStorage.getItem("dmsp.campaignId")?.trim();
  useEffect(() => {
    if (fromUrl) localStorage.setItem("dmsp.campaignId", fromUrl);
  }, [fromUrl]);
  if (!campaignId) return <p>{t("map.noCampaign")}</p>;
  return <CampaignMaps key={campaignId + ":" + table} campaignId={campaignId} table={table} />;
}

function CampaignMaps({ campaignId, table }: { campaignId: string; table: boolean }) {
  const { maps: path } = paths(campaignId);
  const [maps, setMaps] = useState<CampaignMap[]>([]);
  const [trail, setTrail] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    listAll<CampaignMap>(path, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      const sorted = result.sort(bySort);
      setMaps(sorted);
      setTrail(sorted[0] ? [sorted[0].id] : []);
      setLoading(false);
    }, reason => {
      if (controller.signal.aborted) return;
      setError(errorText(reason));
      setLoading(false);
    });
    return () => controller.abort();
  }, [path]);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    setError("");
    setBusy(true);
    try {
      const record = await save<CampaignMap>(path, "POST", {
        ...freshRecord(), campaignId, name: name.trim(), locationEntityId: null, sort: 0,
      });
      setMaps(previous => [...previous, record].sort(bySort));
      setTrail([record.id]);
      setName("");
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  function openMap(id: string) {
    setTrail(previous => {
      const index = previous.indexOf(id);
      return index >= 0 ? previous.slice(0, index + 1) : [...previous, id];
    });
  }

  const map = maps.find(record => record.id === trail.at(-1));
  return (
    <section className="map-feature">
      <h1>{t("nav.map")}</h1>
      {error && <p role="alert">{error}</p>}
      <div className="map-row">
        <label>{t("map.selectMap")}
          <select value={map?.id ?? ""} disabled={loading || busy || maps.length === 0} onChange={event => setTrail([event.target.value])}>
            {!map && <option value="">{t("map.none")}</option>}
            {maps.map(record => <option key={record.id} value={record.id}>{record.name}</option>)}
          </select>
        </label>
        {!table && <form className="map-row" onSubmit={create}>
          <label>{t("map.mapName")}<input required value={name} onChange={event => setName(event.target.value)} /></label>
          <button type="submit" disabled={busy || loading}>{t("map.create")}</button>
        </form>}
      </div>
      {trail.length > 1 && <nav className="map-row map-breadcrumb" aria-label={t("map.breadcrumb")}>
        {trail.map((id, index) => id === map?.id
          ? <span key={id} aria-current="page">{map.name}</span>
          : <button key={id} onClick={() => setTrail(trail.slice(0, index + 1))}>{maps.find(record => record.id === id)?.name}</button>)}
      </nav>}
      {loading && <p role="status">{t("map.loading")}</p>}
      {!loading && !error && !map && <p>{t("map.noMaps")}</p>}
      {map && <MapDetail key={map.id} map={map} maps={maps} table={table} openMap={openMap} />}
    </section>
  );
}

function MapDetail({ map, maps, table, openMap }: {
  map: CampaignMap; maps: CampaignMap[]; table: boolean; openMap: (id: string) => void;
}) {
  const { campaignId } = map;
  const { maps: mapPath, assets } = paths(campaignId);
  const versionsPath = mapPath + "/" + map.id + "/versions";
  const markersPath = mapPath + "/" + map.id + "/markers";
  const [versions, setVersions] = useState<MapVersion[]>([]);
  const [markers, setMarkers] = useState<MapMarker[]>([]);
  const [versionId, setVersionId] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [entity, setEntity] = useState<{ marker: MapMarker; preview: EntityPreview } | null>(null);
  const [placing, setPlacing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [imageError, setImageError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([listAll<MapVersion>(versionsPath, controller.signal), listAll<MapMarker>(markersPath, controller.signal)])
      .then(([newVersions, newMarkers]) => {
        if (controller.signal.aborted) return;
        const sorted = newVersions.sort(bySort);
        setVersions(sorted);
        setMarkers(newMarkers);
        setVersionId(sorted[0]?.id ?? "");
        setLoading(false);
      }, reason => {
        if (controller.signal.aborted) return;
        setError(errorText(reason));
        setLoading(false);
      });
    return () => controller.abort();
  }, [versionsPath, markersPath]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(errorText(reason));
      if (reason instanceof ApiRequestError && reason.code === "version_conflict") {
        try {
          setMarkers(await listAll<MapMarker>(markersPath));
        } catch {
          setError(t("map.requestFailed"));
        }
      }
    } finally {
      setBusy(false);
    }
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const file = fields.get("file");
    const name = String(fields.get("name") ?? "").trim();
    if (!(file instanceof File) || !file.size || !name) return;
    void run(async () => {
      const asset = await uploadAsset(assets, file);
      if (asset.width === null || asset.height === null) {
        setError(t("map.invalidImage"));
        return;
      }
      const version = await save<MapVersion>(versionsPath, "POST", {
        ...freshRecord(), campaignId, mapId: map.id, name, assetId: asset.id,
        width: asset.width, height: asset.height, sort: versions.length,
      });
      setVersions(previous => [...previous, version].sort(bySort));
      setVersionId(version.id);
      setImageError(false);
      form.reset();
    });
  }

  function addMarker(position: Pick<MapMarker, "x" | "y">) {
    void run(async () => {
      const marker = await save<MapMarker>(markersPath, "POST", {
        ...freshRecord(), ...position, campaignId, mapId: map.id, kind: "note",
        entityId: null, label: "", icon: "", childMapId: null, hidden: false,
      });
      setMarkers(previous => [...previous, marker]);
      setPlacing(false);
      select(marker);
    });
  }

  function updateMarker(marker: MapMarker) {
    void run(async () => {
      const updated = await save(markersPath + "/" + marker.id, "PUT", marker);
      setMarkers(previous => previous.map(record => record.id === updated.id ? updated : record));
      setEntity(null);
    });
  }

  function deleteMarker(marker: MapMarker) {
    void run(async () => {
      await api(markersPath + "/" + marker.id, { method: "DELETE", body: JSON.stringify({ version: marker.version }) });
      setMarkers(previous => previous.filter(record => record.id !== marker.id));
      closeMarker();
    });
  }

  function select(marker: MapMarker) {
    setSelectedId(marker.id);
    setEntity(null);
  }

  function closeMarker() {
    setSelectedId("");
    setEntity(null);
  }

  const version = versions.find(record => record.id === versionId);
  const selected = markers.find(record => record.id === selectedId && (!table || !record.hidden));
  const preview = entity?.marker === selected ? entity?.preview : null;
  return <>
    <div className="map-row">
      {version && <label>{t("map.version")}
        <select value={versionId} onChange={event => { setVersionId(event.target.value); setImageError(false); }}>
          {versions.map(record => <option key={record.id} value={record.id}>{record.name}</option>)}
        </select>
      </label>}
      {!table && <form className="map-row" onSubmit={upload}>
        <label>{t("map.versionName")}<input name="name" required /></label>
        <label>{t("map.image")}<input type="file" name="file" required accept="image/png,image/jpeg,image/gif,image/webp,image/bmp,image/avif" /></label>
        <button type="submit" disabled={busy || loading}>{t("map.upload")}</button>
      </form>}
      {!table && version && <button disabled={busy} onClick={() => setPlacing(!placing)}>
        {t(placing ? "map.cancel" : "map.addMarker")}
      </button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {imageError && <p role="alert">{t("map.imageFailed")}</p>}
    {loading && <p role="status">{t("map.loading")}</p>}
    {!loading && !error && !version && <p>{t("map.noVersions")}</p>}
    {version && (version.width > 4096 || version.height > 4096) && <p role="status">{t("map.largeImage")}</p>}
    {placing && <p role="status">{t("map.placeMarker")}</p>}
    {selected && <MarkerPanel key={selected.id + ":" + selected.version} marker={selected} maps={maps}
      table={table} busy={busy} close={closeMarker} openMap={openMap} save={updateMarker}
      remove={() => deleteMarker(selected)}
      openEntity={() => void run(async () => {
        const preview = await api<EntityPreview>(markersPath + "/" + selected.id + "/entity");
        setEntity({ marker: selected, preview });
      })} />}
    {preview && <section className="map-panel">
      <div className="map-row"><strong>{preview.name}</strong><button onClick={() => setEntity(null)}>{t("map.close")}</button></div>
      {preview.summary && <p>{preview.summary}</p>}
      {preview.body && <p className="map-entity-body">{preview.body}</p>}
    </section>}
    {version && <MapCanvas imageUrl={API_BASE + assets + "/" + version.assetId} version={version}
      markers={markers} table={table} placing={placing} busy={busy} add={addMarker}
      move={(marker, position) => updateMarker({ ...marker, ...position })} select={select}
      imageError={() => setImageError(true)} />}
  </>;
}
