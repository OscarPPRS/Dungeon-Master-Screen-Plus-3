import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Entity, MapMarker, MapVersion } from "@dmsp/shared";
import { t } from "../../core/i18n.js";

import { Icon, IconButton, entityIcon } from "../../core/ui/index.js";
import { markerName } from "./atlas-text.js";
import { readMapView, storeMapView } from "./view-state.js";
import { clusterPoints } from "./clusters.js";

export function pinIcon(marker: MapMarker, entity?: Entity) {
  return marker.kind === "party" ? "users" : marker.kind === "note" ? "notes"
    : entity ? entityIcon(entity.type) : "pin";
}

type Position = Pick<MapMarker, "x" | "y">;
interface Props {
  imageUrl: string;
  version: MapVersion;
  markers: MapMarker[];
  table: boolean;
  placing: boolean;
  busy: boolean;
  moving: boolean;
  viewKey: string;
  entities: Map<string, Entity>;
  target?: { marker: MapMarker };
  places: () => void;
  partyTarget: (position: Position) => void;
  add: (position: Position) => void;
  move: (marker: MapMarker, position: Position) => void;
  select: (marker: MapMarker, origin?: HTMLElement) => void;
  selectedId?: string;
  /** Position of a pin being created; shown as a ghost until it is saved or cancelled. */
  draft?: Position;
  /** Points of the route being measured. While set, clicks add points and no pin ghost follows the pointer. */
  route?: Position[];
  imageError: () => void;
}

const LONG_PRESS_MS = 550;

const clamp = (value: number) => Math.min(1, Math.max(0, value));

export function MapCanvas(props: Props) {
  const container = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map>();
  const fitZoom = useRef(0);
  const [portals, setPortals] = useState<Array<{ node: HTMLElement; id: string; children: ReactNode }>>([]);
  const current = useRef(props);
  current.current = props;
  const { width, height, id: versionId, name: versionName } = props.version;
  const { imageUrl, markers, table, busy } = props;

  useEffect(() => {
    const element = container.current!;
    const map = L.map(element, {
      crs: L.CRS.Simple, minZoom: -24, maxZoom: 16, zoomSnap: 0.25,
      attributionControl: false, zoomControl: false,
    });
    mapRef.current = map;
    if (controls.current) L.DomEvent.disableClickPropagation(controls.current);
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(element);
    const ghostGlyph = document.createElement("span");
    ghostGlyph.className = "atlas-ghost";
    const ghost = L.marker([0, 0], {
      interactive: false, keyboard: false, zIndexOffset: 10000,
      icon: L.divIcon({ className: "map-pin", html: ghostGlyph, iconSize: [32, 32] }),
    });
    map.on("mousemove", (event: L.LeafletMouseEvent) => {
      const { placing, busy, version, route } = current.current;
      const { lat, lng } = event.latlng;
      if (placing && !route && !busy && lng >= 0 && lng <= version.width && lat <= 0 && -lat <= version.height) {
        ghost.setLatLng(event.latlng).addTo(map);
      } else ghost.remove();
    });
    map.on("mouseout click hideghost", () => { ghost.remove(); });
    function offerParty(latlng: L.LatLng) {
      const { table, version, busy, partyTarget, route } = current.current;
      const x = latlng.lng / version.width;
      const y = -latlng.lat / version.height;
      if (table && !route && !busy && x >= 0 && x <= 1 && y >= 0 && y <= 1) partyTarget({ x, y });
    }
    map.on("contextmenu", (event: L.LeafletMouseEvent) => offerParty(event.latlng));
    // Touch browsers do not always turn a long press into contextmenu, so detect it directly.
    let press: { id: number; x: number; y: number; timer: number } | undefined;
    const listeners = new AbortController();
    const { signal } = listeners;
    const endPress = () => { if (press) window.clearTimeout(press.timer); press = undefined; };
    element.addEventListener("pointerdown", event => {
      endPress();
      if (event.pointerType !== "touch" || !event.isPrimary || !current.current.table) return;
      if ((event.target as Element).closest(".leaflet-marker-icon, .atlas-controls")) return;
      const { clientX, clientY, pointerId } = event;
      press = { id: pointerId, x: clientX, y: clientY, timer: window.setTimeout(() => {
        press = undefined;
        offerParty(map.mouseEventToLatLng({ clientX, clientY } as MouseEvent));
      }, LONG_PRESS_MS) };
    }, { signal });
    element.addEventListener("pointermove", event => {
      if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) endPress();
    }, { signal });
    for (const type of ["pointerup", "pointercancel"] as const) element.addEventListener(type, endPress, { signal });
    map.on("click", (event: L.LeafletMouseEvent) => {
      const { version, placing, busy, add } = current.current;
      const x = event.latlng.lng / version.width;
      const y = -event.latlng.lat / version.height;
      if (placing && !busy && x >= 0 && x <= 1 && y >= 0 && y <= 1) add({ x, y });
    });
    return () => {
      endPress();
      listeners.abort();
      observer.disconnect();
      map.remove();
      mapRef.current = undefined;
    };
  }, []);

  useEffect(() => { if (!props.placing) mapRef.current?.fire("hideghost"); }, [props.placing]);

  const draftX = props.draft?.x;
  const draftY = props.draft?.y;
  useEffect(() => {
    if (draftX === undefined || draftY === undefined) return;
    const glyph = document.createElement("span");
    glyph.className = "atlas-ghost atlas-ghost-draft";
    const marker = L.marker([-draftY * height, draftX * width], {
      interactive: false, keyboard: false, zIndexOffset: 10000,
      icon: L.divIcon({ className: "map-pin", html: glyph, iconSize: [32, 32] }),
    }).addTo(mapRef.current!);
    return () => { marker.remove(); };
  }, [draftX, draftY, width, height]);

  useEffect(() => {
    if (!props.route?.length) return;
    const points = props.route.map((point): L.LatLngTuple => [-point.y * height, point.x * width]);
    const layer = L.layerGroup([
      L.polyline(points, { interactive: false, className: "atlas-route" }),
      ...points.map(point => L.circleMarker(point, { radius: 5, interactive: false, className: "atlas-route-point" })),
    ]).addTo(mapRef.current!);
    return () => { layer.remove(); };
  }, [props.route, width, height]);

  useEffect(() => {
    const map = mapRef.current!;
    const bounds = L.latLngBounds([-height, 0], [0, width]);
    map.setMaxBounds(bounds.pad(1));
    fitZoom.current = map.getBoundsZoom(bounds);
    const { viewKey } = current.current;
    const saved = readMapView(viewKey);
    if (saved?.versionId === versionId && saved.center && saved.zoom !== undefined) {
      map.setView(saved.center, saved.zoom, { animate: false });
    } else {
      map.fitBounds(bounds, { animate: false });
    }
    function persist() {
      const center = map.getCenter();
      storeMapView(viewKey, { versionId, center: [center.lat, center.lng], zoom: map.getZoom() });
    }
    persist();
    map.on("moveend", persist);
    return () => { map.off("moveend", persist); };
  }, [width, height, versionId]);

  useEffect(() => {
    const map = mapRef.current!;
    const image = L.imageOverlay(imageUrl, [[-height, 0], [0, width]], { alt: versionName, className: "anim-fade" });
    image.on("error", () => current.current.imageError()).addTo(map);
    return () => { image.remove(); };
  }, [imageUrl, width, height, versionName]);

  useEffect(() => {
    const map = mapRef.current!;
    const layer = L.layerGroup().addTo(map);
    const touchFrames = new Set<number>();
    const point = (record: MapMarker): L.LatLngTuple => [-record.y * height, record.x * width];
    function renderPins() {
      touchFrames.forEach(cancelAnimationFrame);
      touchFrames.clear();
      layer.clearLayers();
      const mounted: typeof portals = [];
      const active = markers.filter(record => (record.mapVersionId == null || record.mapVersionId === versionId) &&
        (!table || !record.hidden));
      const points = active.map(record => {
        const projected = map.project(point(record));
        return { x: projected.x, y: projected.y, value: record };
      });
      const { entities, moving } = current.current;
      const hit = table ? 48 : 44;
      const alwaysVisible = ({ value }: (typeof points)[number]) =>
        value.kind === "party" || value.id === current.current.selectedId;
      const pinned = points.filter(alwaysVisible);
      const groups = clusterPoints(points.filter(point => !alwaysVisible(point)), hit);
      for (const group of [...groups, ...pinned.map(point => [point])]) {
        const record = group[0]!.value;
        const position = point(record);
        if (group.length > 1 && map.getZoom() < Math.min(map.getMaxZoom(), fitZoom.current + 3)) {
          const count = document.createElement("span");
          count.textContent = String(group.length);
          const title = t("map.cluster").replace("{count}", String(group.length));
          const marker = L.marker(position, {
            title, alt: title, icon: L.divIcon({ className: "map-cluster", html: count, iconSize: [hit, hit] }),
          }).addTo(layer);
          marker.getElement()?.setAttribute("aria-label", title);
          marker.on("click", () => map.setView(position, map.getZoom() + 1, { animate: false }));
          continue;
        }
        for (const [index, { value: record }] of group.entries()) {
          const original = point(record);
          const angle = 2 * Math.PI * index / group.length;
          const radius = Math.max(hit, hit / (2 * Math.sin(Math.PI / Math.max(2, group.length))));
          const center = map.project(position);
          const display = group.length > 1 && !moving
            ? map.unproject(center.add([Math.cos(angle) * radius, Math.sin(angle) * radius]))
            : original;
          const entity = record.entityId ? entities.get(record.entityId) : undefined;
          const label = markerName(record, entity?.name);
          const type = entity ? t(`world.type.${entity.type}`) : t(`map.kind.${record.kind}`);
          const accessible = [label === type ? "" : type, record.childMapId && t("map.hasChild"), record.hidden && t("map.hiddenPin")]
            .filter(Boolean).join(", ");
          const icon = L.divIcon({
            className: `map-pin map-pin-${record.kind}${record.hidden ? " map-pin-hidden" : ""}${map.getZoom() >= fitZoom.current + 1 ? " map-pin-labelled" : ""}`,
            iconSize: [hit, hit], iconAnchor: [hit / 2, hit / 2],
          });
          const draggable = !busy && (table ? record.kind === "party" : moving);
          const marker = L.marker(display, {
            icon, title: label, alt: label, draggable,
          }).addTo(layer);
          const element = marker.getElement();
          if (element) {
            element.setAttribute("aria-label", label);
            if (accessible) element.setAttribute("aria-description", accessible);
            element.dataset.markerId = record.id;
            element.setAttribute("aria-pressed", String(current.current.selectedId === record.id));
            element.style.setProperty("--pin-tone", entity ? `var(--entity-${entity.type})`
              : record.kind === "party" ? "var(--entity-pc)" : "var(--entity-document)");
            mounted.push({ node: element, id: record.id, children: <>
              <span className="map-pin-body" aria-hidden="true">
                {record.icon || <Icon name={pinIcon(record, entity)} />}
              </span>
              <span className="map-pin-badges">
                {record.childMapId && <Icon name="layers" />}
                {record.hidden && <Icon name="eye-off" />}
              </span>
              <span className="map-pin-label" aria-hidden="true">{label}</span>
            </> });
          }
          element?.addEventListener("keydown", event => {
            if (event.key !== " ") return;
            event.preventDefault();
            event.stopPropagation();
            current.current.select(record, element);
          });
          let touchStart: PointerEvent | undefined;
          let touchFrame = 0;
          element?.addEventListener("pointerdown", event => {
            touchStart = !draggable && event.isPrimary && event.pointerType === "touch" ? event : undefined;
          });
          element?.addEventListener("pointercancel", () => { touchStart = undefined; });
          element?.addEventListener("pointerup", event => {
            const start = touchStart;
            touchStart = undefined;
            // Leaflet focus can shift the canvas before Chromium emits the synthetic click.
            if (start?.pointerId === event.pointerId &&
                Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 8) {
              touchFrame = requestAnimationFrame(() => {
                touchFrames.delete(touchFrame);
                current.current.select(record, element);
              });
              touchFrames.add(touchFrame);
            }
          });
          marker.on("click", () => {
            cancelAnimationFrame(touchFrame);
            touchFrames.delete(touchFrame);
            if (current.current.placing) current.current.add({ x: record.x, y: record.y });
            else current.current.select(record, element);
          });
          marker.on("dragend", () => {
            const { lat, lng } = marker.getLatLng();
            const next = { x: clamp(lng / width), y: clamp(-lat / height) };
            marker.setLatLng(display);
            current.current.move(record, next);
          });
        }
      }
      setPortals(mounted);
    }
    renderPins();
    map.on("zoomend", renderPins);
    return () => {
      map.off("zoomend", renderPins);
      touchFrames.forEach(cancelAnimationFrame);
      layer.remove();
    };
  }, [width, height, versionId, markers, table, busy, props.entities, props.moving]);

  useEffect(() => {
    for (const pin of container.current!.querySelectorAll<HTMLElement>("[data-marker-id]")) {
      const selected = pin.dataset.markerId === props.selectedId;
      pin.setAttribute("aria-pressed", String(selected));
    }
  }, [props.selectedId, portals]);

  useEffect(() => {
    if (!props.target) return;
    const { marker } = props.target;
    const map = mapRef.current!;
    map.setView([-marker.y * height, marker.x * width], Math.max(map.getZoom(), fitZoom.current + 3),
      { animate: false });
    // One short highlight so the eye finds the pin after the jump (no motion under reduced motion).
    const timer = window.setTimeout(() => {
      const pin = container.current?.querySelector<HTMLElement>(`[data-marker-id="${CSS.escape(marker.id)}"] .map-pin-body`);
      pin?.classList.remove("map-pin-found");
      void pin?.offsetWidth;
      pin?.classList.add("map-pin-found");
    }, 60);
    return () => window.clearTimeout(timer);
  }, [props.target, width, height]);

  return <>
    <div ref={container} className={props.placing ? "map-canvas map-placing" : "map-canvas"}
      role="region" aria-label={t("map.canvas")}>
    <div ref={controls} className="atlas-controls">
      <IconButton icon="plus" label={t("map.zoomIn")} onClick={() => mapRef.current?.zoomIn(1, { animate: false })} />
      <IconButton icon="minus" label={t("map.zoomOut")} onClick={() => mapRef.current?.zoomOut(1, { animate: false })} />
      <IconButton icon="maximize" label={t("map.fit")} onClick={() => mapRef.current?.fitBounds([[-height, 0], [0, width]], { animate: false })} />
      <IconButton icon="list" label={t("map.places")} onClick={props.places} />
    </div></div>
    {portals.map(({ node, id, children }) => createPortal(children, node, id))}
  </>;
}
