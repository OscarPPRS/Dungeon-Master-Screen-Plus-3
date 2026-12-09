/**
 * Modal confirmation on a native <dialog> (focus trap, Escape and the top layer come from the browser).
 *
 * Controlled:
 *   <ConfirmDialog open={asking} tone="danger" title={t("tables.delete")} confirmLabel={t("tables.delete")}
 *     onConfirm={remove} onCancel={() => setAsking(false)}>{t("tables.deletePrompt")}</ConfirmDialog>
 *
 * Promise style (replaces window.confirm):
 *   const [confirmDialog, confirm] = useConfirm();
 *   async function remove() { if (await confirm({ title: …, message: …, tone: "danger" })) … }
 *   return <>{confirmDialog}…</>;
 *
 * Danger dialogs focus Cancel first so Enter never destroys by accident.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { t } from "../i18n.js";
import { Button } from "./Button.js";
import { Icon } from "./Icon.js";

export interface ConfirmDialogProps {
  open: boolean;
  title: ReactNode;
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "default" | "danger";
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  // Keep it mounted while the close animation runs.
  const [mounted, setMounted] = useState(props.open);
  useEffect(() => { if (props.open) setMounted(true); }, [props.open]);
  return mounted ? <ConfirmDialogView {...props} onClosed={() => setMounted(false)} /> : null;
}

function ConfirmDialogView({ open, title, children, confirmLabel, cancelLabel, tone = "default", onConfirm, onCancel, onClosed }:
  ConfirmDialogProps & { onClosed: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    const element = dialog.current!;
    if (open) {
      element.classList.remove("is-closing");
      if (!element.open) element.showModal();
      (tone === "danger" ? cancel : confirm).current?.focus();
      return;
    }
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced || !element.open) { element.close(); onClosed(); return; }
    element.classList.add("is-closing");
    const timer = window.setTimeout(() => { element.close(); onClosed(); }, 140);
    return () => window.clearTimeout(timer);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  return <dialog ref={dialog} className={"ui-dialog anim-dialog" + (tone === "danger" ? " is-danger" : "")}
    aria-labelledby={titleId} aria-describedby={children ? bodyId : undefined}
    onCancel={event => { event.preventDefault(); onCancel(); }}>
    <div className="ui-dialog-head">
      {tone === "danger" && <span className="ui-dialog-seal"><Icon name="warning" /></span>}
      <h2 id={titleId}>{title}</h2>
    </div>
    {children && <div id={bodyId} className="ui-dialog-body">{children}</div>}
    <div className="ui-dialog-actions">
      <Button ref={cancel} onClick={onCancel}>{cancelLabel ?? t("ui.confirm.cancel")}</Button>
      <Button ref={confirm} variant={tone === "danger" ? "danger" : "primary"} onClick={onConfirm}>
        {confirmLabel ?? t("ui.confirm.ok")}
      </Button>
    </div>
  </dialog>;
}

export interface ConfirmRequest {
  title: ReactNode;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "default" | "danger";
}

export function useConfirm(): [ReactNode, (request: ConfirmRequest) => Promise<boolean>] {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const [open, setOpen] = useState(false);
  const resolver = useRef<(value: boolean) => void>();
  const ask = useCallback((next: ConfirmRequest) => {
    resolver.current?.(false);
    setRequest(next);
    setOpen(true);
    return new Promise<boolean>(resolve => { resolver.current = resolve; });
  }, []);
  function settle(value: boolean) {
    resolver.current?.(value);
    resolver.current = undefined;
    setOpen(false);
  }
  useEffect(() => () => resolver.current?.(false), []);
  const element = request ? <ConfirmDialog open={open} title={request.title} tone={request.tone}
    confirmLabel={request.confirmLabel} cancelLabel={request.cancelLabel}
    onConfirm={() => settle(true)} onCancel={() => settle(false)}>{request.message}</ConfirmDialog> : null;
  return [element, ask];
}
