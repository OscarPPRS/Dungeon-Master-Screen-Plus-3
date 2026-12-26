import { useEffect, useMemo, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { API_BASE, type CampaignMap, type Entity, type MapMarker, type MapVersion } from "@dmsp/shared";
import { api, ApiRequestError } from "../../core/api.js";
import { getLanguage, t } from "../../core/i18n.js";
import { MapCanvas, pinIcon } from "./MapCanvas.js";
import { MarkerPanel } from "./MarkerPanel.js";
import { TableWorldEntry } from "../world/TableWorldEntry.js";
import { errorText, freshRecord, listAll, paths, save, uploadAsset, type EntitySummary } from "./requests.js";
import { AtlasPanel } from "./AtlasPanel.js";
import { atlasText, markerName } from "./atlas-text.js";
import { Button, Chip, EmptyState, Icon, IconButton, PageHeader, Skeleton, useConfirm, useToast } from "../../core/ui/index.js";
import { entitiesPath, useRequest } from "../world/requests.js";
import { readMapView } from "./view-state.js";
import { RulerPanel } from "./RulerPanel.js";
import type { Point } from "./measure.js";
import "./map.css";

const bySort = (a: CampaignMap | MapVersion, b: CampaignMap | MapVersion) => a.sort - b.sort || a.name.localeCompare(b.name);
const pinFilters = ["linked", "submap", "hidden"] as const;
type PinFilter = typeof pinFilters[number];
const matchesPin = (marker: MapMarker, filter?: PinFilter) => !filter ||
  (filter === "linked" ? Boolean(marker.entityId) : filter === "submap" ? Boolean(marker.childMapId) : marker.hidden);
const deleteRecord = (path: string, version: number) =>
  api(path, { method: "DELETE", body: JSON.stringify({ version }) });

export default function MapPage({ table = false }: { table?: boolean }) {
  const [query] = useSearchParams();
  const fromUrl = query.get("campaign")?.trim();
  const campaignId = fromUrl || localStorage.getItem("dmsp.campaignId")?.trim();
  useEffect(() => {
    if (fromUrl) localStorage.setItem("dmsp.campaignId", fromUrl);
  }, [fromUrl]);
  if (!campaignId) return <EmptyState title={t("map.chooseCampaign")} icon="map" action={<Link className="ui-button ui-primary" to="/manage/campaigns"><Icon name="campaigns" />{t("nav.campaigns")}</Link>} />;
  return <CampaignMaps key={campaignId + ":" + table} campaignId={campaignId} table={table} />;
}

function CampaignMaps({ campaignId, table }: { campaignId: string; table: boolean }) {
  const { maps: path } = paths(campaignId);
  const [confirmDialog, confirm] = useConfirm();
  const [revision, retry] = useState(0);
  const [maps, setMaps] = useState<CampaignMap[]>([]);
  const [query, setQuery] = useSearchParams();
  const requested = useRef(query.get("map"));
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
      const first = sorted.find(record => record.id === requested.current) ?? sorted[0];
      setTrail(first ? [first.id] : []);
      setLoading(false);
    }, reason => {
      if (controller.signal.aborted) return;
      setError(errorText(reason));
      setLoading(false);
    });
    return () => controller.abort();
  }, [path, revision]);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    setError("");
    setBusy(true);
    try {
      const record = await save<CampaignMap>(path, "POST", {
        ...freshRecord(), campaignId, name: name.trim(), locationEntityId: null, sort: 0, scaleWidth: null, scaleUnit: getLanguage() === "es" ? "km" : "mi",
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
  const mapId = map?.id;
  useEffect(() => {
    if (!mapId) return;
    setQuery(previous => {
      const next = new URLSearchParams(previous);
      next.set("map", mapId);
      return next;
    }, { replace: true });
  }, [mapId, setQuery]);
  async function deleteMap(record: CampaignMap) {
    if (busy || !await confirm({ title: t("map.deleteMap"), message: t("map.confirmDeleteMap") + " " + record.name, tone: "danger" })) return;
    setError("");
    setBusy(true);
    try {
      await deleteRecord(path + "/" + record.id, record.version);
      const remaining = maps.filter(item => item.id !== record.id);
      const parent = trail.at(-2);
      setMaps(remaining);
      setTrail(parent ? trail.slice(0, -1) : remaining[0] ? [remaining[0].id] : []);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }
  const switcher = <nav className="map-breadcrumb map-row" aria-label={t("map.breadcrumb")}>
    {trail.slice(0, -1).map((id, index) => <span className="map-crumb" key={id}>
      <Button onClick={() => setTrail(trail.slice(0, index + 1))}>{maps.find(record => record.id === id)?.name}</Button>
      <Icon name="chevron-right" />
    </span>)}
    <select aria-label={t("map.selectMap")} value={map?.id ?? ""} disabled={loading || busy}
      onChange={event => setTrail([event.target.value])}>
      {maps.map(record => <option key={record.id} value={record.id}>{record.name}</option>)}
    </select>
  </nav>;
  const management = <>
    {map && <div className="map-row atlas-current-version">
      <span><Icon name="map" /> {map.name}</span>
      <details className="world-overflow is-below is-menu is-actions">
        <summary className="ui-button ui-ghost ui-icon-button" aria-label={t("map.mapActions")} title={t("map.mapActions")}><Icon name="more" /></summary>
        <div className="world-editor-overflow">
          <Button icon="delete" variant="ghost" disabled={busy} onClick={() => void deleteMap(map)}>{t("map.deleteMap")}</Button>
        </div>
      </details>
    </div>}
    <form className="map-row" onSubmit={create}>
      <label>{t(map ? "map.newMap" : "map.mapName")}<input required value={name} onChange={event => setName(event.target.value)} /></label>
      <Button type="submit" icon="plus" disabled={busy || loading}>{t("map.create")}</Button>
    </form>
  </>;
  return <section className={map ? "map-feature atlas-open" : "map-feature"}>
    {!map && <PageHeader title={t("nav.map")} />}
    {confirmDialog}
    {error && <EmptyState compact title={error} icon="warning" action={<Button onClick={() => {
      setLoading(true);
      setError("");
      retry(revision + 1);
    }}>{t("map.retry")}</Button>} />}
    {loading && <Skeleton />}
    {!loading && !error && !map && <EmptyState title={t(table ? "map.tableEmpty" : "map.manageEmpty")}
      icon="map" action={!table && management} />}
    {map && <MapDetail key={map.id} map={map} maps={maps} table={table} openMap={openMap}
      onChange={record => setMaps(previous => previous.map(item => item.id === record.id ? record : item))}
      switcher={switcher} management={management} />}
  </section>;
}

function MapDetail({ map, maps, table, openMap, switcher, management, onChange }: {
  onChange: (map: CampaignMap) => void;
  switcher: ReactNode; management: ReactNode;
  map: CampaignMap; maps: CampaignMap[]; table: boolean; openMap: (id: string) => void;
}) {
  const { campaignId } = map;
  const { maps: mapPath, assets } = paths(campaignId);
  const versionsPath = mapPath + "/" + map.id + "/versions";
  const markersPath = mapPath + "/" + map.id + "/markers";
  const toast = useToast();
  const [confirmDialog, confirm] = useConfirm();
  const viewKey = `dmsp.map.view.${campaignId}.${map.id}`;
  const [drawer, setDrawer] = useState<"manage" | "places">();
  const [placeQuery, setPlaceQuery] = useState("");
  const [query, setQuery] = useSearchParams();
  const pinFilter = pinFilters.find(key => key === query.get("pins"));
  const setPinFilter = (value?: PinFilter) => setQuery(previous => {
    const next = new URLSearchParams(previous);
    if (value) next.set("pins", value);
    else next.delete("pins");
    return next;
  }, { replace: true });
  const [route, setRoute] = useState<Point[]>();
  const [target, setTarget] = useState<{ marker: MapMarker }>();
  const [moving, setMoving] = useState(false);
  const [draftPosition, setDraftPosition] = useState<Pick<MapMarker, "x" | "y">>();
  const [file, setFile] = useState<File>();
  const [thumbnail, setThumbnail] = useState("");
  const [partyMode, setPartyMode] = useState<"move" | "split">();
  const [partyId, setPartyId] = useState("");
  const [partyLabel, setPartyLabel] = useState("");
  const [partyTarget, setPartyTarget] = useState<Pick<MapMarker, "x" | "y">>();
  const [draftEntity, setDraftEntity] = useState("");
  const [draftLabel, setDraftLabel] = useState("");
  // Pin summaries by entity ID; null marks a link the server no longer resolves.
  const [summaries, setSummaries] = useState(new Map<string, EntitySummary | null>());
  const [summaryRevision, refreshSummaries] = useState(0);
  const fetchedRevision = useRef(0);
  const [revision, retry] = useState(0);
  const [versions, setVersions] = useState<MapVersion[]>([]);
  // Pins load apart from the versions, so the image can start first. Until they arrive nothing can be placed.
  const [markers, setMarkers] = useState<MapMarker[]>([]);
  const [markerRevision, retryMarkers] = useState(0);
  const [markersReady, setMarkersReady] = useState(false);
  const [markersError, setMarkersError] = useState("");
  const [versionId, setVersionId] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const trigger = useRef<HTMLElement | null>(null);
  const canvasArea = useRef<HTMLDivElement>(null);
  const returnFocus = useRef(false);
  const [placing, setPlacing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const busy = saving || !markersReady;
  const [error, setError] = useState("");
  const [imageError, setImageError] = useState(false);

  useEffect(() => {
    if (!placing && !drawer && !partyTarget && !partyMode && !route) return;
    function cancel(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setDrawer(undefined);
      setDraftPosition(undefined);
      setPartyTarget(undefined);
      setPartyMode(undefined);
      setPlacing(false);
      setRoute(undefined);
    }
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, [placing, drawer, partyTarget, partyMode, route]);

  const entitySearch = useRequest<Entity[]>(draftPosition
    ? entitiesPath(campaignId) + "?" + new URLSearchParams({ q: draftEntity.trim() }) : null, 0, true, 120);
  useEffect(() => {
    if (!file) { setThumbnail(""); return; }
    const url = URL.createObjectURL(file);
    setThumbnail(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    const controller = new AbortController();
    listAll<MapVersion>(versionsPath, controller.signal).then(newVersions => {
      if (controller.signal.aborted) return;
      const sorted = newVersions.sort(bySort);
      setVersions(sorted);
      const saved = readMapView(viewKey);
      setVersionId(sorted.find(version => version.id === saved?.versionId)?.id ?? sorted[0]?.id ?? "");
      setLoading(false);
    }, reason => {
      if (controller.signal.aborted) return;
      setError(errorText(reason));
      setLoading(false);
    });
    return () => controller.abort();
  }, [versionsPath, viewKey, revision]);

  useEffect(() => {
    const controller = new AbortController();
    listAll<MapMarker>(markersPath, controller.signal).then(newMarkers => {
      if (controller.signal.aborted) return;
      setMarkers(newMarkers);
      setMarkersReady(true);
    }, reason => {
      if (controller.signal.aborted) return;
      setMarkersError(errorText(reason));
    });
    return () => controller.abort();
  }, [markersPath, markerRevision]);

  async function run(action: () => Promise<void>) {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(errorText(reason));
      if (reason instanceof ApiRequestError && reason.code === "version_conflict") {
        try {
          setMarkers(await listAll<MapMarker>(markersPath));
          setMarkersReady(true);
          setMarkersError("");
        } catch {
          setError(t("map.requestFailed"));
        }
      }
    } finally {
      setSaving(false);
    }
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const name = String(fields.get("name") ?? "").trim() || (file instanceof File ? file.name.replace(/\.[^.]+$/, "") : "");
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
      setFile(undefined);
    });
  }

  function addMarker(position: Pick<MapMarker, "x" | "y">) {
    if (!version || draftPosition || busy) return;
    closeMarker();
    setDraftEntity("");
    setDraftLabel("");
    setDraftPosition(position);
  }

  function savePin(entity?: Entity) {
    if (!version || !draftPosition) return;
    void run(async () => {
      const marker = await save<MapMarker>(markersPath, "POST", {
        ...freshRecord(), ...draftPosition, campaignId, mapId: map.id, kind: entity ? "entity" : "note",
        mapVersionId: version.id, entityId: entity?.id ?? null,
        label: draftLabel.trim() || entity?.name || "", icon: "", childMapId: null, hidden: false,
      });
      if (entity) setSummaries(previous => new Map(previous).set(entity.id, { id: entity.id, name: entity.name, type: entity.type }));
      setMarkers(previous => [...previous, marker]);
      setDraftPosition(undefined);
      toast.success(t("map.pinSaved"), { action: { label: t("map.undo"), onClick: () => {
        void deleteRecord(markersPath + "/" + marker.id, marker.version).then(
          () => setMarkers(previous => previous.filter(record => record.id !== marker.id)),
          reason => toast.error(errorText(reason)),
        );
      } } });
    });
  }

  function moveMarker(marker: MapMarker, position: Pick<MapMarker, "x" | "y">) {
    void run(async () => {
      const path = markersPath + "/" + marker.id;
      const updated = await save(path, "PUT", { ...marker, ...position });
      setMarkers(previous => previous.map(record => record.id === updated.id ? updated : record));
      toast.success(t(marker.kind === "party" ? "map.partyMoved" : "map.pinMoved"), { action: { label: t("map.undo"), onClick: () => {
        void save(path, "PUT", { ...updated, x: marker.x, y: marker.y }).then(
          restored => setMarkers(previous => previous.map(record => record.id === restored.id ? restored : record)),
          reason => toast.error(errorText(reason)),
        );
      } } });
    });
  }

  function updateMarker(marker: MapMarker) {
    void run(async () => {
      const updated = await save(markersPath + "/" + marker.id, "PUT", marker);
      setMarkers(previous => previous.map(record => record.id === updated.id ? updated : record));
    });
  }

  function deleteMarker(marker: MapMarker) {
    void run(async () => {
      await deleteRecord(markersPath + "/" + marker.id, marker.version);
      setMarkers(previous => previous.filter(record => record.id !== marker.id));
      closeMarker(true);
    });
  }

  function select(marker: MapMarker, origin?: HTMLElement) {
    if (table && marker.kind === "party") return;
    trigger.current = origin ?? null;
    setSelectedId(marker.id);
  }

  function closeMarker(restore = false) {
    returnFocus.current = restore;
    // The entry may have been edited from the panel.
    if (selected?.entityId) refreshSummaries(value => value + 1);
    setSelectedId("");
  }

  useLayoutEffect(() => {
    if (selectedId || !returnFocus.current) return;
    returnFocus.current = false;
    const origin = trigger.current?.isConnected ? trigger.current : canvasArea.current;
    origin?.focus({ preventScroll: true });
  }, [selectedId]);

  const version = versions.find(record => record.id === versionId);
  async function deleteVersion(record: MapVersion) {
    if (!await confirm({ title: t("map.deleteVersion"), message: t("map.confirmDeleteVersion") + " " + record.name, tone: "danger" })) return;
    void run(async () => {
      await deleteRecord(versionsPath + "/" + record.id, record.version);
      const remaining = versions.filter(item => item.id !== record.id);
      setVersions(remaining);
      setMarkers(previous => previous.filter(marker => marker.mapVersionId !== record.id));
      setVersionId(remaining[0]?.id ?? "");
      setImageError(false);
      setPlacing(false);
      closeMarker();
    });
  }
  const selected = markers.find(record => record.id === selectedId &&
    (record.mapVersionId == null || record.mapVersionId === versionId) && (!table || !record.hidden));
  // Stable while nothing changes: MapCanvas redraws its pins (and drops their focus) when this array changes.
  const shown = useMemo(() => markers.filter(marker => marker.kind === "party" || matchesPin(marker, pinFilter)), [markers, pinFilter]);
  const visible = shown.filter(marker => (marker.mapVersionId == null || marker.mapVersionId === versionId) &&
    (!table || !marker.hidden));
  // Summaries cover the pins of this version, whatever the filter; each link is read once until a refresh.
  const links = [...new Set(markers.flatMap(marker => marker.entityId && (!table || !marker.hidden) &&
    (marker.mapVersionId == null || marker.mapVersionId === versionId) ? [marker.entityId] : []))].sort();
  const linkedKey = links.join(",");
  const missingLinks = links.some(id => !summaries.has(id));
  const linkedPath = mapPath + "/" + map.id + "/linked-entities?" +
    new URLSearchParams({ hidden: String(!table), versionId });
  useEffect(() => {
    if (!versionId || !missingLinks && fetchedRevision.current === summaryRevision) return;
    const controller = new AbortController();
    listAll<EntitySummary>(linkedPath, controller.signal).then(found => {
      if (controller.signal.aborted) return;
      fetchedRevision.current = summaryRevision;
      setSummaries(previous => {
        const next = new Map(previous);
        for (const id of linkedKey.split(",").filter(Boolean)) next.set(id, null);
        for (const item of found) next.set(item.id, item);
        return next;
      });
    }, () => {}); // Pins without a summary still show their own label.
    return () => controller.abort();
  }, [linkedPath, linkedKey, versionId, missingLinks, summaryRevision]);
  const entities = useMemo(() => new Map([...summaries].flatMap(([id, item]) => item ? [[id, item] as const] : [])), [summaries]);
  const largeImage = version && Math.max(version.width, version.height) > 4096;
  function saveScale(scaleWidth: number, scaleUnit: CampaignMap["scaleUnit"]) {
    void run(async () => {
      onChange(await save<CampaignMap>(mapPath + "/" + map.id, "PUT", { ...map, scaleWidth, scaleUnit }));
    });
  }
  /** One map tool at a time: placing a pin, moving pins, measuring or placing the party. */
  function stopTools() {
    setPlacing(false);
    setMoving(false);
    setRoute(undefined);
    setDraftPosition(undefined);
    setPartyMode(undefined);
    setPartyTarget(undefined);
  }
  const groups = visible.filter(marker => marker.kind === "party")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const party = groups.find(marker => marker.id === partyId) ?? groups[0];

  function placeParty(position: Pick<MapMarker, "x" | "y">) {
    if (busy) return;
    if (party && partyMode !== "split") {
      moveMarker(party, position);
    } else {
      const base = t("map.kind.party");
      let label = base;
      for (let index = 2; markers.some(marker => marker.kind === "party" && marker.label === label); index++) {
        label = `${base} ${index}`;
      }
      void run(async () => {
        const marker = await save<MapMarker>(markersPath, "POST", {
          ...freshRecord(), ...position, campaignId, mapId: map.id, kind: "party",
          mapVersionId: null, entityId: null, childMapId: null, icon: "", hidden: false,
          label: partyLabel.trim() || label,
        });
        setMarkers(previous => [...previous, marker]);
        setPartyId(marker.id);
        setPartyLabel("");
      });
    }
    setPartyTarget(undefined);
    setPartyMode(undefined);
  }

  async function regroup() {
    if (!party || groups.length < 2 || !version) return;
    if (!await confirm({
      title: t("map.regroup"), message: t("map.regroupConfirm").replace("{name}", nameOf(party)),
      confirmLabel: t("map.regroup"), tone: "danger",
    })) return;
    void run(async () => {
      const { removed } = await api<{ removed: string[] }>(markersPath + "/regroup", {
        method: "POST",
        body: JSON.stringify({
          keep: party.id, mapVersionId: version.id,
          groups: groups.map(({ id, version }) => ({ id, version })),
        }),
      });
      setMarkers(previous => previous.filter(marker => !removed.includes(marker.id)));
      setPartyId(party.id);
      setPartyMode(undefined);
      setPartyTarget(undefined);
    });
  }
  const nameOf = (marker: MapMarker) => markerName(marker, entities.get(marker.entityId ?? "")?.name);
  function chooseVersion(id: string) {
    setVersionId(id);
    setImageError(false);
    setDraftPosition(undefined);
    setPartyMode(undefined);
    setPartyTarget(undefined);
    closeMarker();
  }

  return <div className="atlas-layout">
    {confirmDialog}
    <div ref={canvasArea} className="atlas-map" tabIndex={-1} aria-busy={!markersReady && !markersError}>
      {version && <MapCanvas imageUrl={API_BASE + assets + "/" + version.assetId} version={version}
        markers={shown} table={table} placing={placing || Boolean(partyMode) || Boolean(route)} moving={moving} busy={route ? saving : busy}
        add={route ? point => setRoute([...route, point]) : table ? placeParty : addMarker} route={route}
        entities={entities} viewKey={viewKey} move={moveMarker} select={select} target={target}
        places={() => setDrawer(drawer === "places" ? undefined : "places")}
        partyTarget={position => { if (!partyMode) setPartyTarget(position); }}
        selectedId={selected?.id} draft={draftPosition} imageError={() => setImageError(true)} />}
      <div className="atlas-tools atlas-surface">
        {switcher}
        {version && versions.length > 1 && versions.length <= 4 && <div className="ui-segmented" role="group" aria-label={t("map.version")}>
          {versions.map(record => <Button key={record.id} variant="ghost" aria-pressed={versionId === record.id}
            disabled={saving} onClick={() => chooseVersion(record.id)}>{record.name}</Button>)}
        </div>}
        {version && versions.length > 4 && <select aria-label={t("map.version")} value={versionId} disabled={saving} onChange={event => chooseVersion(event.target.value)}>
          {versions.map(record => <option key={record.id} value={record.id}>{record.name}</option>)}
        </select>}
        {table && version && <>
          {groups.length > 1 && <select aria-label={t("map.kind.party")} value={party?.id} disabled={busy}
            onChange={event => setPartyId(event.target.value)}>
            {groups.map(marker => <option key={marker.id} value={marker.id}>{nameOf(marker)}</option>)}
          </select>}
          <Button icon="users" disabled={busy} aria-pressed={partyMode === "move"} onClick={() => {
            stopTools();
            if (partyMode !== "move") setPartyMode("move");
            setPartyLabel("");
          }}>{t("map.moveParty")}</Button>
          {party && <Button disabled={busy} aria-pressed={partyMode === "split"} onClick={() => {
            stopTools();
            if (partyMode !== "split") setPartyMode("split");
          }}>{t("map.splitParty")}</Button>}
          {groups.length > 1 && <Button disabled={busy} onClick={() => void regroup()}>{t("map.regroup")}</Button>}
        </>}
        {!table && version && <Button icon="pin" disabled={busy} aria-pressed={placing}
          onClick={() => { stopTools(); setPlacing(!placing); setDrawer(undefined); }}>{t("map.addMarker")}</Button>}
        {!table && version && <Button icon="drag-handle" aria-pressed={moving}
          onClick={() => { stopTools(); setMoving(!moving); }}>{t("map.movePins")}</Button>}
        {version && <Button icon="ruler" aria-pressed={Boolean(route)}
          onClick={() => { stopTools(); if (!route) { setRoute([]); setDrawer(undefined); } }}>{t("map.measure")}</Button>}
        {!table && <IconButton icon="settings" label={t("map.manage")} aria-expanded={drawer === "manage"}
          onClick={() => setDrawer(drawer === "manage" ? undefined : "manage")} />}
        {pinFilter && <Chip selected onRemove={() => setPinFilter()}>{t(`map.pins.${pinFilter}`)}</Chip>}
      </div>
      {(error || markersError || imageError || !version || placing || partyMode || partyTarget || route || largeImage) && <div className="atlas-status atlas-surface">
        {error && <EmptyState compact title={error} icon="warning" action={!version && <Button onClick={() => {
          setLoading(true);
          setError("");
          retry(revision + 1);
        }}>{t("map.retry")}</Button>} />}
        {markersError && <EmptyState compact title={markersError} icon="warning" action={<Button onClick={() => {
          setMarkersError("");
          retryMarkers(markerRevision + 1);
        }}>{t("map.retry")}</Button>} />}
        {imageError && <p role="alert">{t("map.imageFailed")}</p>}
        {loading && <Skeleton />}
        {!loading && !error && !version && <EmptyState icon="map" title={t("map.noVersions")}
          action={!table && <Button onClick={() => setDrawer("manage")}>{t("map.upload")}</Button>} />}
        {largeImage && !placing && !route && <p role="status">{t("map.largeImage")}</p>}
        {placing && <p role="status">{t("map.placeMarker")}</p>}
        {route && version && <RulerPanel map={map} version={version} route={route} busy={saving}
          undo={() => setRoute(route.slice(0, -1))} clear={() => setRoute([])} setScale={saveScale} />}
        {partyMode && <p role="status">{t("map.placeParty")}</p>}
        {partyMode === "split" && <label>{t("map.partyName")}
          <input value={partyLabel} maxLength={120} onChange={event => setPartyLabel(event.target.value)} />
        </label>}
        {partyTarget && <Button icon="users" disabled={busy} onClick={() => placeParty(partyTarget)}>
          {t("map.movePartyHere")}
        </Button>}
      </div>}
      {drawer && <aside className="atlas-drawer atlas-surface anim-slide-end" aria-label={t(drawer === "manage" ? "map.manage" : "map.places")}>
        <header><h2>{t(drawer === "manage" ? "map.manage" : "map.places")}</h2>
          <IconButton icon="close" label={t("map.closePanel")} onClick={() => setDrawer(undefined)} />
        </header>
        {drawer === "manage" ? <>
          <section className="atlas-drawer-section" aria-labelledby="atlas-versions-title">
            <h3 id="atlas-versions-title">{t("map.imageVersions")}</h3>
            {version && <div className="map-row atlas-current-version">
              <span><Icon name="map" /> {version.name}</span>
              <details className="world-overflow is-below is-menu is-actions">
                <summary className="ui-button ui-ghost ui-icon-button" aria-label={t("map.versionActions")} title={t("map.versionActions")}><Icon name="more" /></summary>
                <div className="world-editor-overflow">
                  <Button icon="delete" variant="ghost" disabled={busy} onClick={() => void deleteVersion(version)}>{t("map.deleteVersion")}</Button>
                </div>
              </details>
            </div>}
          <form className="map-row" onSubmit={upload}>
            <label>{t("map.versionName")}<input name="name" /></label>
            <label className="atlas-dropzone" onDragOver={event => event.preventDefault()} onDrop={event => {
              event.preventDefault();
              const dropped = event.dataTransfer.files[0];
              if (dropped) setFile(dropped);
            }}>
              <span>{file?.name ?? t("map.chooseImage")}</span>
              {thumbnail && <img src={thumbnail} alt="" />}
              <input className="sr-only" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/bmp,image/avif"
                onChange={event => setFile(event.target.files?.[0])} />
            </label>
            <Button type="submit" icon="plus" disabled={saving || loading || !file}>{t("map.upload")}</Button>
          </form>
          </section>
          <section className="atlas-drawer-section" aria-labelledby="atlas-maps-title">
            <h3 id="atlas-maps-title">{t("map.maps")}</h3>
            {management}
          </section>
        </> : <>
          <input type="search" autoFocus aria-label={t("map.searchPlaces")} placeholder={t("map.searchPlaces")}
            value={placeQuery} onChange={event => setPlaceQuery(event.target.value)} />
          <div className="world-type-strip" role="group" aria-label={t("map.pins")}>
            <Chip selected={!pinFilter} onClick={() => setPinFilter()}>{t("world.all")}</Chip>
            {pinFilters.filter(key => key !== "hidden" || !table).map(key => <Chip key={key} selected={pinFilter === key}
              onClick={() => setPinFilter(key)}>{t(`map.pins.${key}`)}</Chip>)}
          </div>
          <ul className="atlas-place-list">{visible.filter(marker => nameOf(marker).toLocaleLowerCase().includes(placeQuery.toLocaleLowerCase()))
            .sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map(marker => <li key={marker.id}>
              <Button variant="ghost" icon={pinIcon(marker, entities.get(marker.entityId ?? ""))} onClick={() => {
                setTarget({ marker });
                select(marker);
                setDrawer(undefined);
              }}>{nameOf(marker)} {marker.childMapId && <Icon name="map" label={t("map.hasChild")} />}</Button>
            </li>)}</ul>
        </>}
      </aside>}
      {draftPosition && <form className="atlas-draft atlas-surface anim-pop" onSubmit={event => {
        event.preventDefault();
        if (!draftEntity.trim()) savePin();
        else if (entitySearch?.data?.[0]) savePin(entitySearch.data[0]);
      }}>
        <label>{t("map.linkTo")}<input type="search" autoFocus value={draftEntity}
          onChange={event => setDraftEntity(event.target.value)}
          onKeyDown={event => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }} /></label>
        {entitySearch?.error && <p role="alert">{entitySearch.error}</p>}
        <ul className="atlas-place-list">{entitySearch?.data?.slice(0, 8).map(entity => <li key={entity.id}>
          <Button variant="ghost" disabled={busy} onClick={() => savePin(entity)}>{entity.name}</Button>
        </li>)}</ul>
        <label>{t("map.label")}<input value={draftLabel} onChange={event => setDraftLabel(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); savePin(); } }} /></label>
        <div className="map-row">
          <Button variant="primary" disabled={busy} onClick={() => savePin()}>{t("map.saveNote")}</Button>
          <Button variant="ghost" onClick={() => setDraftPosition(undefined)}>{t("map.cancel")}</Button>
        </div>
      </form>}
    </div>
    {selected && <AtlasPanel key={selected.id} title={nameOf(selected)} table={table} close={() => closeMarker(true)}>
      <MarkerPanel key={selected.id + ":" + selected.version} marker={selected} maps={maps} versions={versions}
        table={table} busy={busy} openMap={openMap} save={updateMarker} remove={() => deleteMarker(selected)} />
      {selected.entityId && <TableWorldEntry campaignId={campaignId} entityId={selected.entityId} />}
    </AtlasPanel>}
  </div>;
}
