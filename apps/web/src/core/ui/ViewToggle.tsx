/**
 * List / cards / grid switch, remembered per page in localStorage ("dmsp.view.<pageKey>").
 *
 *   const [view, setView] = useViewMode("sessions", "list");
 *   <ViewToggle value={view} onChange={setView} options={["list", "cards"]} />
 *   <CardGrid view={view}>…</CardGrid>
 *
 * Renders a labelled group of icon toggle buttons (aria-pressed); the current mode is also announced by name.
 */
import { useCallback, useState } from "react";
import { t } from "../i18n.js";
import { IconButton } from "./Button.js";
import { readStored, writeStored } from "./theme.js";

export type ViewMode = "list" | "cards" | "grid";
const modes: ViewMode[] = ["list", "cards", "grid"];

export function useViewMode(pageKey: string, fallback: ViewMode = "cards"): [ViewMode, (mode: ViewMode) => void] {
  const key = "dmsp.view." + pageKey;
  const [mode, setMode] = useState<ViewMode>(() => {
    const stored = readStored(key) as ViewMode | null;
    return stored && modes.includes(stored) ? stored : fallback;
  });
  const update = useCallback((next: ViewMode) => {
    setMode(next);
    writeStored(key, next);
  }, [key]);
  return [mode, update];
}

export interface ViewToggleProps {
  value: ViewMode;
  onChange: (mode: ViewMode) => void;
  options?: ViewMode[];
  /** Group label; defaults to "View". */
  label?: string;
  className?: string;
}

export function ViewToggle({ value, onChange, options = modes, label, className }: ViewToggleProps) {
  return <div role="group" aria-label={label ?? t("ui.view")} className={"ui-segmented" + (className ? " " + className : "")}>
    {options.map(mode => <IconButton key={mode} icon={mode} label={t(`ui.view.${mode}`)} pressed={mode === value}
      onClick={() => onChange(mode)} />)}
  </div>;
}
