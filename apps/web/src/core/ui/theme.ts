/**
 * Theme preference. "oled" (Mesa Táctica OLED) is the default; "leather" restores Ink & Leather
 * (also matched if localStorage stores legacy "dark"); "parchment" is the light theme.
 * index.html applies the stored value before the first paint, so there is no flash.
 *
 *   const [theme, setTheme] = useTheme();
 */
import { useSyncExternalStore } from "react";

export type Theme = "oled" | "leather" | "parchment";
export const themeKey = "dmsp.theme";
export const themeOrder: readonly Theme[] = ["oled", "leather", "parchment"];
const themeColors: Record<Theme, string> = { oled: "#090b0e", leather: "#14110e", parchment: "#ece0c6" };
const listeners = new Set<() => void>();

/** Safe localStorage access: the preference only lasts for the visit when storage is blocked. */
export function readStored(key: string): string | null {
  try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; }
}

export function writeStored(key: string, value: string): void {
  try { globalThis.localStorage?.setItem(key, value); } catch { /* keep the in-memory value */ }
}

export function normalizeTheme(value: string | null | undefined): Theme {
  if (value === "parchment") return "parchment";
  if (value === "leather" || value === "dark") return "leather";
  return "oled";
}

export function getTheme(): Theme {
  if (typeof document !== "undefined") return normalizeTheme(document.documentElement.dataset.theme);
  return "oled";
}

export function setTheme(theme: Theme): void {
  const next = normalizeTheme(theme);
  const root = document.documentElement;
  root.dataset.theme = next;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", themeColors[next]);
  writeStored(themeKey, next);
  listeners.forEach(listener => listener());
}

export function cycleTheme(): Theme {
  const current = getTheme();
  const next = themeOrder[(themeOrder.indexOf(current) + 1) % themeOrder.length]!;
  setTheme(next);
  return next;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useTheme(): [Theme, (theme: Theme) => void] {
  return [useSyncExternalStore(subscribe, getTheme, () => "oled" as Theme), setTheme];
}
