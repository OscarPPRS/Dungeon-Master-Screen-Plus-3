import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { MapMarker, MapVersion } from "@dmsp/shared";
import { t } from "../../core/i18n.js";

import { Icon, IconButton, entityIcon } from "../../core/ui/index.js";
import { markerName } from "./atlas-text.js";
import { readMapView, storeMapView } from "./view-state.js";
import { clusterPoints } from "./clusters.js";
import type { EntitySummary } from "./requests.js";

export function pinIcon(marker: MapMarker, entity?: EntitySummary) {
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
  entities: Map<string, EntitySummary>;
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

type Portal = { node: HTMLElement; id: string; children: ReactNode };
/** Everything a pin draws besides its position. */
type PinLook = {
  label: string; accessible: string; tone: string; glyph: string; icon: ReturnType<typeof pinIcon>;
  kind: MapMarker["kind"]; child: boolean; hidden: boolean; labelled: boolean;
};
type Pin = { marker: L.Marker; position: L.LatLng; record?: MapMarker; look?: string; portal?: Portal; touchFrame: number };

const LONG_PRESS_MS = 550;

const clamp = (value: number) => Math.min(1, Math.max(0, value));

export function MapCanvas(props: Props) {
  const container = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map>();
  const fitZoom = useRef(0);
  const [portals, setPortals] = useState<Portal[]>([]);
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

  // Pins are kept by ID and updated in place, so saving, filtering, zooming or moving one pin keeps the
  // nodes, listeners and focus of the rest.
  const syncPins = useRef<() => void>();
  useEffect(() => {
    const map = mapRef.current!;
    const layer = L.layerGroup().addTo(map);
    const hit = table ? 48 : 44;
    let pins = new Map<string, Pin>();
    let shown: Portal[] = [];
    const point = (record: MapMarker) => L.latLng(-record.y * height, record.x * width);

    function cluster(count: number, position: L.LatLng): Pin {
      const glyph = document.createElement("span");
      glyph.textContent = String(count);
      const title = t("map.cluster").replace("{count}", String(count));
      const marker = L.marker(position, {
        title, alt: title, icon: L.divIcon({ className: "map-cluster", html: glyph, iconSize: [hit, hit] }),
      }).addTo(layer);
      marker.getElement()?.setAttribute("aria-label", title);
      marker.on("click", () => map.setView(position, map.getZoom() + 1, { animate: false }));
      return { marker, position, touchFrame: 0 };
    }

    function createPin(record: MapMarker, position: L.LatLng): Pin {
      const marker = L.marker(position, {
        icon: L.divIcon({ className: "map-pin", iconSize: [hit, hit], iconAnchor: [hit / 2, hit / 2] }),
      }).addTo(layer);
      const pin: Pin = { marker, position, record, touchFrame: 0 };
      const element = marker.getElement()!;
      element.dataset.markerId = record.id;
      element.setAttribute("aria-pressed", String(current.current.selectedId === record.id));
      const select = () => current.current.select(pin.record!, element);
      element.addEventListener("keydown", event => {
        if (event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        select();
      });
      let touchStart: PointerEvent | undefined;
      element.addEventListener("pointerdown", event => {
        touchStart = !marker.dragging?.enabled() && event.isPrimary && event.pointerType === "touch" ? event : undefined;
      });
      element.addEventListener("pointercancel", () => { touchStart = undefined; });
      element.addEventListener("pointerup", event => {
        const start = touchStart;
        touchStart = undefined;
        // Leaflet focus can shift the canvas before Chromium emits the synthetic click.
        if (start?.pointerId === event.pointerId &&
            Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 8) {
          pin.touchFrame = requestAnimationFrame(select);
        }
      });
      marker.on("click", () => {
        cancelAnimationFrame(pin.touchFrame);
        const { x, y } = pin.record!;
        if (current.current.placing) current.current.add({ x, y });
        else select();
      });
      marker.on("dragend", () => {
        const { lat, lng } = marker.getLatLng();
        marker.setLatLng(pin.position);
        current.current.move(pin.record!, { x: clamp(lng / width), y: clamp(-lat / height) });
      });
      return pin;
    }

    function paint(pin: Pin, look: PinLook) {
      const key = JSON.stringify(look);
      if (pin.look === key) return;
      pin.look = key;
      const element = pin.marker.getElement()!;
      const { label, accessible, tone, glyph, icon, kind, child, hidden, labelled } = look;
      element.title = label;
      element.setAttribute("aria-label", label);
      if (accessible) element.setAttribute("aria-description", accessible);
      else element.removeAttribute("aria-description");
      element.style.setProperty("--pin-tone", tone);
      for (const each of ["entity", "party", "note"]) element.classList.toggle("map-pin-" + each, each === kind);
      element.classList.toggle("map-pin-hidden", hidden);
      element.classList.toggle("map-pin-labelled", labelled);
      pin.portal = { node: element, id: pin.record!.id, children: <>
        <span className="map-pin-body" aria-hidden="true">
          {glyph || <Icon name={icon} />}
        </span>
        <span className="map-pin-badges">
          {child && <Icon name="layers" />}
          {hidden && <Icon name="eye-off" />}
        </span>
        <span className="map-pin-label" aria-hidden="true">{label}</span>
      </> };
    }

    function drop(pin: Pin) {
      cancelAnimationFrame(pin.touchFrame);
      layer.removeLayer(pin.marker);
    }

    function renderPins() {
      const { markers, busy, entities, moving, selectedId } = current.current;
      const next = new Map<string, Pin>();
      const mounted: Portal[] = [];
      const active = markers.filter(record => (record.mapVersionId == null || record.mapVersionId === versionId) &&
        (!table || !record.hidden));
      const points = active.map(record => {
        const projected = map.project(point(record));
        return { x: projected.x, y: projected.y, value: record };
      });
      const zoom = map.getZoom();
      const alwaysVisible = ({ value }: (typeof points)[number]) =>
        value.kind === "party" || value.id === selectedId;
      const pinned = points.filter(alwaysVisible);
      const groups = clusterPoints(points.filter(point => !alwaysVisible(point)), hit);
      for (const group of [...groups, ...pinned.map(point => [point])]) {
        const position = point(group[0]!.value);
        if (group.length > 1 && zoom < Math.min(map.getMaxZoom(), fitZoom.current + 3)) {
          const key = ["cluster", position.lat, position.lng, ...group.map(({ value }) => value.id)].join(" ");
          next.set(key, pins.get(key) ?? cluster(group.length, position));
          continue;
        }
        for (const [index, { value: record }] of group.entries()) {
          const angle = 2 * Math.PI * index / group.length;
          const radius = Math.max(hit, hit / (2 * Math.sin(Math.PI / Math.max(2, group.length))));
          const display = group.length > 1 && !moving
            ? map.unproject(map.project(position).add([Math.cos(angle) * radius, Math.sin(angle) * radius]))
            : point(record);
          const entity = record.entityId ? entities.get(record.entityId) : undefined;
          const label = markerName(record, entity?.name);
          const type = entity ? t(`world.type.${entity.type}`) : t(`map.kind.${record.kind}`);
          const pin = pins.get(record.id) ?? createPin(record, display);
          pin.record = record;
          if (!pin.position.equals(display, 0)) pin.marker.setLatLng(pin.position = display);
          paint(pin, {
            label, kind: record.kind, glyph: record.icon, icon: pinIcon(record, entity),
            accessible: [label === type ? "" : type, record.childMapId && t("map.hasChild"), record.hidden && t("map.hiddenPin")]
              .filter(Boolean).join(", "),
            tone: entity ? `var(--entity-${entity.type})` : record.kind === "party" ? "var(--entity-pc)" : "var(--entity-document)",
            child: Boolean(record.childMapId), hidden: record.hidden, labelled: zoom >= fitZoom.current + 1,
          });
          const draggable = !busy && (table ? record.kind === "party" : moving);
          const { dragging } = pin.marker;
          if (dragging && dragging.enabled() !== draggable) {
            if (draggable) dragging.enable();
            else dragging.disable();
          }
          next.set(record.id, pin);
          mounted.push(pin.portal!);
        }
      }
      for (const [key, pin] of pins) if (!next.has(key)) drop(pin);
      pins = next;
      if (mounted.length !== shown.length || mounted.some((portal, index) => portal !== shown[index])) {
        shown = mounted;
        setPortals(mounted);
      }
    }
    syncPins.current = renderPins;
    map.on("zoomend", renderPins);
    return () => {
      syncPins.current = undefined;
      map.off("zoomend", renderPins);
      pins.forEach(drop);
      layer.remove();
    };
  }, [width, height, versionId, table]);

  // Declared after the layer effect, so it also draws a newly created layer.
  useEffect(() => { syncPins.current?.(); }, [width, height, versionId, table, markers, busy, props.entities, props.moving]);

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
