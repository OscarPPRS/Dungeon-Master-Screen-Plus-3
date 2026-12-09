export type MapView = { versionId: string; center?: [number, number]; zoom?: number };

export function readMapView(key: string): MapView | undefined {
  try {
    const value: MapView = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof value?.versionId !== "string") return;
    if (value.center?.length === 2 && value.center.every(Number.isFinite) && Number.isFinite(value.zoom)) return value;
    return { versionId: value.versionId };
  } catch {
    return undefined;
  }
}

export function storeMapView(key: string, value: MapView) {
  try { sessionStorage.setItem(key, JSON.stringify(value)); }
  catch { /* Storage can be disabled. */ }
}
