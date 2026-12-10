/* Add inside a dialog. Reserve --hit space on the left and, for height, at the bottom. */
import { useEffect, useRef, type PointerEvent, type RefObject } from "react";
import { t } from "../i18n.js";
import type { ShellMode } from "../campaign-scope.js";
import "./sheet-resize.css";

type Axis = "width" | "height";

export function SheetResize({ sheet, mode, name, height }: {
  sheet: RefObject<HTMLDialogElement>;
  mode: ShellMode;
  name: string;
  height?: boolean;
}) {
  const key = `dmsp.sheet.${mode}.${name}`;
  return <>
    <Handle sheet={sheet} axis="width" storage={key + ".width"} />
    {height && <Handle sheet={sheet} axis="height" storage={key + ".height"} />}
  </>;
}

function Handle({ sheet, axis, storage }: {
  sheet: RefObject<HTMLDialogElement>;
  axis: Axis;
  storage: string;
}) {
  const drag = useRef<{ id: number; start: number; size: number; moved: boolean }>();
  const lastTap = useRef(0);
  const horizontal = axis === "width";
  const property = "--sheet-" + axis;
  const size = () => horizontal ? sheet.current!.offsetWidth : sheet.current!.offsetHeight;
  const position = (event: PointerEvent) => horizontal ? -event.clientX : event.clientY;

  useEffect(() => {
    const element = sheet.current!;
    element.style.removeProperty(property);
    try {
      const saved = Number(localStorage.getItem(storage));
      if (Number.isFinite(saved) && saved > 0) element.style.setProperty(property, saved + "px");
    } catch { /* Storage is optional. */ }
  }, [sheet, property, storage]);

  function apply(value: number) {
    sheet.current!.style.setProperty(property, Math.max(0, value) + "px");
  }

  function persist() {
    const value = size();
    apply(value);
    try { localStorage.setItem(storage, String(value)); }
    catch { /* Keep the size for this opening. */ }
  }

  function reset() {
    sheet.current!.style.removeProperty(property);
    try { localStorage.removeItem(storage); }
    catch { /* The default still applies to this opening. */ }
  }

  return <button type="button" className={`ui-sheet-resize is-${axis}`}
    aria-label={t(horizontal ? "ui.sheet.width" : "ui.sheet.height")}
    aria-keyshortcuts={horizontal ? "ArrowLeft ArrowRight Enter" : "ArrowUp ArrowDown Enter"}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id: event.pointerId, start: position(event), size: size(), moved: false };
    }}
    onPointerMove={event => {
      const active = drag.current;
      if (active?.id !== event.pointerId) return;
      const delta = position(event) - active.start;
      if (!active.moved && Math.abs(delta) < 4) return;
      active.moved = true;
      apply(active.size + delta);
    }}
    onLostPointerCapture={event => {
      if (drag.current?.id !== event.pointerId) return;
      if (drag.current.moved) persist();
      drag.current = undefined;
      lastTap.current = 0;
    }}
    onPointerUp={event => {
      const active = drag.current;
      if (active?.id !== event.pointerId) return;
      drag.current = undefined;
      if (active.moved) {
        persist();
        lastTap.current = 0;
      } else {
        if (lastTap.current && event.timeStamp - lastTap.current < 350) {
          reset();
          lastTap.current = 0;
        } else {
          lastTap.current = event.timeStamp;
        }
      }
    }}
    onClick={event => { if (event.detail === 0) reset(); }}
    onKeyDown={event => {
      const grow = horizontal ? "ArrowLeft" : "ArrowDown";
      const shrink = horizontal ? "ArrowRight" : "ArrowUp";
      if (event.key !== grow && event.key !== shrink) return;
      event.preventDefault();
      apply(size() + (event.key === grow ? 16 : -16));
      persist();
    }} />;
}
