import { createContext, useContext, useState, type ReactNode } from "react";
import type { EntityType } from "@dmsp/shared";
import { t, type MessageKey } from "../../core/i18n.js";
import { EmptyState, Skeleton, Button } from "../../core/ui/index.js";
import { conflict, errorText } from "./requests.js";

export const typeOrder: EntityType[] = ["location", "npc", "faction", "shop", "item", "monster", "threat", "pc", "document"];
export const typeLabel = (type: EntityType) => t(`world.type.${type}`);
export const typeGroup = (type: EntityType) => t(`world.group.${type}`);
export const fieldLabel = (name: string) => t(`world.field.${name}` as MessageKey);
export const optionLabel = (name: string) => t(`world.option.${name}` as MessageKey);

export function RequestStatus({ result, empty }: { result?: { error?: string }; empty?: boolean }) {
  if (!result) return <div role="status" aria-label={t("world.loading")}><Skeleton /></div>;
  if (result.error) return <p role="alert">{result.error}</p>;
  return empty ? <EmptyState icon="compass" title={t("world.empty")} /> : null;
}

export function useMutation() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

export function MutationError({ error, reload }: { error: unknown; reload?: () => void }) {
  return error ? <div className="world-row" role="alert">
    <span>{errorText(error)}</span>
    {conflict(error) && reload && <Button onClick={reload}>{t("world.reload")}</Button>}
  </div> : null;
}

export const FieldErrors = createContext<ReadonlyMap<string, string>>(new Map());

export function Field({ name, children }: { name: string; children: ReactNode }) {
  const error = useContext(FieldErrors).get(name);
  return <label className="world-field"><span className="world-field-label">{fieldLabel(name)}</span>{children}
    {error && <small className="world-field-error" role="alert">{error}</small>}
  </label>;
}

/**
 * Popovers built on <details> (overflow menus, the calendar badge) close on an outside press or Escape,
 * and menus close after one of their actions is chosen. Installed once for the whole World feature.
 */
const popovers = "details.world-overflow[open], details.world-calendar-compact[open]";
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", event => {
    for (const element of document.querySelectorAll<HTMLDetailsElement>(popovers)) {
      if (!element.contains(event.target as Node)) element.open = false;
    }
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    const element = (event.target as Element | null)?.closest?.<HTMLDetailsElement>(popovers);
    if (!element) return;
    event.preventDefault();
    element.open = false;
    element.querySelector("summary")?.focus();
  });
  document.addEventListener("click", event => {
    const button = (event.target as Element | null)?.closest?.("button");
    const menu = button?.closest<HTMLDetailsElement>("details.world-overflow[open]");
    if (menu && !button!.closest("summary")) menu.open = false;
  });
}
