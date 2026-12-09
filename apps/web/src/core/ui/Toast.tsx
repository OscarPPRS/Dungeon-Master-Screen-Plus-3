/**
 * Short confirmations that disappear by themselves. The shell already renders <ToastProvider>.
 *
 *   const toast = useToast();
 *   toast.success(t("sessions.saved"));
 *   toast.error(t("world.saveFailed"), { duration: 0 });   // 0 = stays until dismissed
 *   toast.show(t("x"), { kind: "info", action: { label: t("x.undo"), onClick: undo } });
 *
 * Success/info are announced politely, errors assertively (aria-live regions that are always in the DOM).
 * Don't use a toast for the only copy of an error the user must act on: keep that inline next to the form.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { t } from "../i18n.js";
import { Icon, type IconName } from "./Icon.js";

export type ToastKind = "success" | "error" | "info";
export interface ToastOptions {
  kind?: ToastKind;
  /** Milliseconds; default 4000 (errors 7000). 0 keeps it until dismissed. */
  duration?: number;
  action?: { label: string; onClick: () => void };
}
interface ToastItem extends Required<Pick<ToastOptions, "kind" | "duration">> {
  id: number;
  message: string;
  action?: ToastOptions["action"];
  leaving?: boolean;
}
export interface ToastApi {
  show(message: string, options?: ToastOptions): number;
  success(message: string, options?: Omit<ToastOptions, "kind">): number;
  error(message: string, options?: Omit<ToastOptions, "kind">): number;
  info(message: string, options?: Omit<ToastOptions, "kind">): number;
  dismiss(id: number): void;
}

const kindIcon: Record<ToastKind, IconName> = { success: "success", error: "error", info: "info" };
const noop: ToastApi = { show: () => 0, success: () => 0, error: () => 0, info: () => 0, dismiss: () => {} };
const ToastContext = createContext<ToastApi>(noop);
const maxVisible = 4;

export function useToast(): ToastApi {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, number>());

  const remove = useCallback((id: number) => {
    setItems(list => list.filter(item => item.id !== id));
  }, []);

  const dismiss = useCallback((id: number) => {
    window.clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setItems(list => list.map(item => item.id === id ? { ...item, leaving: true } : item));
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    window.setTimeout(() => remove(id), reduced ? 0 : 160);
  }, [remove]);

  const show = useCallback((message: string, options: ToastOptions = {}) => {
    const kind = options.kind ?? "info";
    const duration = options.duration ?? (kind === "error" ? 7000 : 4000);
    const id = nextId.current++;
    setItems(list => [...list, { id, message, kind, duration, action: options.action }].slice(-maxVisible));
    if (duration > 0) timers.current.set(id, window.setTimeout(() => dismiss(id), duration));
    return id;
  }, [dismiss]);

  useEffect(() => () => timers.current.forEach(timer => window.clearTimeout(timer)), []);

  const api = useMemo<ToastApi>(() => ({
    show, dismiss,
    success: (message, options) => show(message, { ...options, kind: "success" }),
    error: (message, options) => show(message, { ...options, kind: "error" }),
    info: (message, options) => show(message, { ...options, kind: "info" }),
  }), [show, dismiss]);

  const render = (urgent: boolean) => items.filter(item => (item.kind === "error") === urgent).map(item =>
    <div key={item.id} className={`ui-toast is-${item.kind}` + (item.leaving ? " is-leaving" : "")}>
      <Icon name={kindIcon[item.kind]} className="ui-toast-icon" />
      <p>{item.message}</p>
      {item.action && <button type="button" className="ui-button ui-ghost" onClick={() => {
        item.action!.onClick();
        dismiss(item.id);
      }}>{item.action.label}</button>}
      <button type="button" className="ui-button ui-ghost ui-icon-button" aria-label={t("ui.toast.dismiss")}
        title={t("ui.toast.dismiss")} onClick={() => dismiss(item.id)}><Icon name="close" /></button>
    </div>);

  return <ToastContext.Provider value={api}>
    {children}
    <div className="ui-toasts">
      <div aria-live="polite" aria-atomic="false">{render(false)}</div>
      <div aria-live="assertive" aria-atomic="false">{render(true)}</div>
    </div>
  </ToastContext.Provider>;
}
