import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { MapMarker, MapVersion } from "@dmsp/shared";
import { t } from "../../core/i18n.js";

type Position = Pick<MapMarker, "x" | "y">;
interface Props {
  imageUrl: string;
  version: MapVersion;
  markers: MapMarker[];
  table: boolean;
  placing: boolean;
  busy: boolean;
  add: (position: Position) => void;
  move: (marker: MapMarker, position: Position) => void;
  select: (marker: MapMarker) => void;
  imageError: () => void;
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));

export function MapCanvas(props: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map>();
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
    const zoom = L.control.zoom({
      zoomInTitle: t("map.zoomIn"), zoomOutTitle: t("map.zoomOut"),
      zoomInText: "+", zoomOutText: "−",
    }).addTo(map);
    zoom.getContainer()?.classList.add("map-zoom");
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(element);
    map.on("click", (event: L.LeafletMouseEvent) => {
      const { version, placing, busy, add } = current.current;
      const x = event.latlng.lng / version.width;
      const y = -event.latlng.lat / version.height;
      if (placing && !busy && x >= 0 && x <= 1 && y >= 0 && y <= 1) add({ x, y });
    });
    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = undefined;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current!;
    const bounds = L.latLngBounds([-height, 0], [0, width]);
    map.setMaxBounds(bounds.pad(1));
    map.fitBounds(bounds);
    // Keep an image visible on resize while preserving user zoom after the initial fit.
    const element = container.current!;
    if (element.clientWidth === 0 || element.clientHeight === 0) {
      const observer = new ResizeObserver(() => {
        if (element.clientWidth && element.clientHeight) {
          map.invalidateSize();
          map.fitBounds(bounds);
          observer.disconnect();
        }
      });
      observer.observe(element);
      return () => observer.disconnect();
    }
  }, [width, height]);

  useEffect(() => {
    const map = mapRef.current!;
    const image = L.imageOverlay(imageUrl, [[-height, 0], [0, width]], { alt: versionName });
    image.on("error", () => current.current.imageError()).addTo(map);
    return () => { image.remove(); };
  }, [imageUrl, width, height, versionName]);

  useEffect(() => {
    const layer = L.layerGroup().addTo(mapRef.current!);
    for (const record of markers) {
      if (record.mapVersionId != null && record.mapVersionId !== versionId) continue;
      if (table && record.hidden) continue;
      const glyph = document.createElement("span");
      glyph.textContent = record.icon || ({ note: "•", party: "◆", entity: "●" })[record.kind];
      glyph.setAttribute("aria-hidden", "true");
      const label = record.label || t(`map.kind.${record.kind}`);
      const icon = L.divIcon({
        className: `map-pin map-pin-${record.kind}${record.hidden ? " map-pin-hidden" : ""}`,
        html: glyph, iconSize: [48, 48], iconAnchor: [24, 24],
      });
      const position: L.LatLngTuple = [-record.y * height, record.x * width];
      const draggable = !busy && (!table || record.kind === "party");
      const marker = L.marker(position, {
        icon, title: label, alt: label, draggable,
      }).addTo(layer);
      const element = marker.getElement();
      element?.setAttribute("aria-label", label);
      let touchStart: PointerEvent | undefined;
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
          current.current.select(record);
        }
      });
      marker.on("click", () => current.current.select(record));
      marker.on("dragend", () => {
        const { lat, lng } = marker.getLatLng();
        const next = { x: clamp(lng / width), y: clamp(-lat / height) };
        marker.setLatLng(position);
        current.current.move(record, next);
      });
    }
    return () => { layer.remove(); };
  }, [width, height, versionId, markers, table, busy]);

  return <div ref={container} className={props.placing ? "map-canvas map-placing" : "map-canvas"}
    role="region" aria-label={t("map.canvas")} />;
}
