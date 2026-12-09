/**
 * Theme preference. Dark is the default; "parchment" sets <html data-theme="parchment">.
 * index.html applies the stored value before the first paint, so there is no flash.
 *
 *   const [theme, setTheme] = useTheme();
 */
import { useSyncExternalStore } from "react";

export type Theme = "dark" | "parchment";
export const themeKey = "dmsp.theme";
const themeColors: Record<Theme, string> = { dark: "#14110e", parchment: "#ece0c6" };
const listeners = new Set<() => void>();

/** Safe localStorage access: the preference only lasts for the visit when storage is blocked. */
export function readStored(key: string): string | null {
  try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; }
}

export function writeStored(key: string, value: string): void {
  try { globalThis.localStorage?.setItem(key, value); } catch { /* keep the in-memory value */ }
}

export function getTheme(): Theme {
  if (typeof document !== "undefined" && document.documentElement.dataset.theme === "parchment") return "parchment";
  return "dark";
}

export function setTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "parchment") root.dataset.theme = theme;
  else delete root.dataset.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", themeColors[theme]);
  writeStored(themeKey, theme);
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useTheme(): [Theme, (theme: Theme) => void] {
  return [useSyncExternalStore(subscribe, getTheme, () => "dark" as Theme), setTheme];
}
