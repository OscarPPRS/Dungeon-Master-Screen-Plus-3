/**
 * Drag-to-reorder with mouse, touch and pen (Pointer Events), plus a keyboard alternative. No dependencies.
 *
 * Simple form:
 *   <Sortable as="ul" items={steps} getKey={s => s.id} getLabel={s => s.title}
 *     onReorder={(from, to) => setSteps(arrayMove(steps, from, to))}
 *     renderItem={(step, { handle }) => <><DragHandle {...handle} />{step.title}</>} />
 *
 * Hook form (when you need your own markup):
 *   const sortable = useSortable({ items, getKey, getLabel, onReorder });
 *   <ul>{items.map((item, i) => <li key={getKey(item)} {...sortable.itemProps(item, i)}>
 *     <DragHandle {...sortable.handleProps(item, i)} /> …</li>)}</ul>
 *   {sortable.status}   ← render once: live region + instructions for screen readers
 *
 * Only the handle starts a drag (so lists still scroll by touch). Focused handle: ↑/← and ↓/→ move one place,
 * Home/End move to the ends; each move is announced. `sortable.move(index, ±1)` for explicit buttons.
 * axis "y" (default) for vertical lists with any item height, "x" for rows, "grid" for equal-size tiles.
 * During a drag only CSS transforms change (no React renders per frame), which keeps the tablet at 60 fps.
 */
import { forwardRef, useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { t } from "../i18n.js";
import { Icon } from "./Icon.js";

export function arrayMove<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}

export interface SortableOptions<T> {
  items: readonly T[];
  getKey: (item: T) => string;
  onReorder: (from: number, to: number) => void;
  /** Plain-text name used in announcements and the handle label. */
  getLabel?: (item: T) => string;
  axis?: "y" | "x" | "grid";
  disabled?: boolean;
}

export interface DragHandleProps {
  ref: (element: HTMLButtonElement | null) => void;
  onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  "aria-label": string;
  "aria-describedby": string;
  disabled?: boolean;
}

interface DragState {
  key: string;
  from: number;
  over: number;
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  active: boolean;
  elements: HTMLElement[];
  rects: DOMRect[];
  scroller: HTMLElement | null;
  scrollStart: number;
  frame: number;
  handle: HTMLButtonElement;
  /** Listener references from the render that started the drag, so cleanup removes exactly those. */
  listeners: { move: (event: globalThis.PointerEvent) => void; up: (event: globalThis.PointerEvent) => void; cancel: (event: globalThis.PointerEvent) => void };
}

const threshold = 4;
const edge = 48;

function scrollParent(element: HTMLElement | null): HTMLElement | null {
  for (let node = element?.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return document.scrollingElement as HTMLElement | null;
}

function reducedMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

export function useSortable<T>({ items, getKey, onReorder, getLabel, axis = "y", disabled }: SortableOptions<T>) {
  const elements = useRef(new Map<string, HTMLElement>());
  const handles = useRef(new Map<string, HTMLButtonElement>());
  const drag = useRef<DragState | null>(null);
  const latest = useRef({ items, getKey, onReorder, getLabel, axis });
  latest.current = { items, getKey, onReorder, getLabel, axis };
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const instructionsId = useId();

  const label = useCallback((item: T) => latest.current.getLabel?.(item) ?? latest.current.getKey(item), []);

  const announce = useCallback((item: T, index: number) => {
    setAnnouncement(t("ui.sortable.moved").replace("{label}", label(item))
      .replace("{position}", String(index + 1)).replace("{total}", String(latest.current.items.length)));
  }, [label]);

  /** Moves an item by `delta` places (keyboard and explicit buttons). Keeps focus on its handle. */
  const move = useCallback((index: number, delta: number) => {
    const { items: list, getKey: keyOf, onReorder: reorder } = latest.current;
    const to = Math.max(0, Math.min(list.length - 1, index + delta));
    if (to === index) return;
    const item = list[index] as T;
    flushSync(() => reorder(index, to));
    handles.current.get(keyOf(item))?.focus();
    announce(item, to);
  }, [announce]);

  function offsets(state: DragState, over: number) {
    const { rects, from } = state;
    const mode = latest.current.axis;
    const shifts = rects.map(() => ({ x: 0, y: 0 }));
    if (mode === "grid") {
      for (let i = 0; i < rects.length; i++) {
        if (i === from) continue;
        const target = from < over && i > from && i <= over ? i - 1 : from > over && i >= over && i < from ? i + 1 : i;
        shifts[i] = { x: rects[target]!.left - rects[i]!.left, y: rects[target]!.top - rects[i]!.top };
      }
      return { shifts, final: { x: rects[over]!.left - rects[from]!.left, y: rects[over]!.top - rects[from]!.top } };
    }
    const vertical = mode === "y";
    const start = (r: DOMRect) => vertical ? r.top : r.left;
    const end = (r: DOMRect) => vertical ? r.bottom : r.right;
    const neighbour = rects[from + 1] ?? rects[from - 1]!;
    const gap = neighbour ? Math.max(0, from + 1 < rects.length
      ? start(rects[from + 1]!) - end(rects[from]!) : start(rects[from]!) - end(rects[from - 1]!)) : 0;
    const size = end(rects[from]!) - start(rects[from]!) + gap;
    let final = 0;
    for (let i = 0; i < rects.length; i++) {
      let shift = 0;
      if (from < over && i > from && i <= over) { shift = -size; final += end(rects[i]!) - start(rects[i]!) + gap; }
      if (from > over && i >= over && i < from) { shift = size; final -= end(rects[i]!) - start(rects[i]!) + gap; }
      shifts[i] = vertical ? { x: 0, y: shift } : { x: shift, y: 0 };
    }
    return { shifts, final: vertical ? { x: 0, y: final } : { x: final, y: 0 } };
  }

  function overIndex(state: DragState, dx: number, dy: number) {
    const { rects, from } = state;
    const mode = latest.current.axis;
    const origin = rects[from]!;
    const cx = origin.left + origin.width / 2 + dx;
    const cy = origin.top + origin.height / 2 + dy;
    if (mode === "grid") {
      let best = from;
      let distance = Infinity;
      rects.forEach((rect, i) => {
        const d = Math.hypot(rect.left + rect.width / 2 - cx, rect.top + rect.height / 2 - cy);
        if (d < distance) { distance = d; best = i; }
      });
      return best;
    }
    const centre = mode === "y" ? cy : cx;
    const mid = (r: DOMRect) => mode === "y" ? r.top + r.height / 2 : r.left + r.width / 2;
    let over = from;
    for (let i = from + 1; i < rects.length && centre > mid(rects[i]!); i++) over = i;
    for (let i = from - 1; i >= 0 && centre < mid(rects[i]!); i--) over = i;
    return over;
  }

  function scrollDelta(state: DragState) {
    return state.scroller ? state.scroller.scrollTop - state.scrollStart : 0;
  }

  function update(state: DragState) {
    const mode = latest.current.axis;
    const dy = state.lastY - state.startY + scrollDelta(state);
    const dx = state.lastX - state.startX;
    const x = mode === "y" ? 0 : dx;
    const y = mode === "x" ? 0 : dy;
    state.elements[state.from]!.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    const over = overIndex(state, x, y);
    if (over === state.over) return;
    state.over = over;
    const { shifts } = offsets(state, over);
    state.elements.forEach((element, i) => {
      const shift = shifts[i]!;
      if (i !== state.from) element.style.transform = shift.x || shift.y ? `translate3d(${shift.x}px, ${shift.y}px, 0)` : "";
    });
  }

  function autoScroll() {
    const state = drag.current;
    if (!state?.active || !state.scroller) return;
    const box = state.scroller === document.scrollingElement
      ? { top: 0, bottom: window.innerHeight } : state.scroller.getBoundingClientRect();
    const speed = state.lastY < box.top + edge ? -10 : state.lastY > box.bottom - edge ? 10 : 0;
    if (speed) {
      state.scroller.scrollTop += speed;
      update(state);
      state.frame = requestAnimationFrame(autoScroll);
    } else state.frame = 0;
  }

  function cleanup(state: DragState) {
    cancelAnimationFrame(state.frame);
    window.removeEventListener("pointermove", state.listeners.move);
    window.removeEventListener("pointerup", state.listeners.up);
    window.removeEventListener("pointercancel", state.listeners.cancel);
    document.body.classList.remove("ui-sorting");
    drag.current = null;
  }

  function reset(state: DragState) {
    state.elements.forEach(element => {
      element.style.transition = "none";
      element.style.transform = "";
      element.classList.remove("is-dragging");
    });
    void state.elements[0]?.offsetHeight;
    state.elements.forEach(element => { element.style.transition = ""; });
    setDraggingKey(null);
  }

  function onMove(event: globalThis.PointerEvent) {
    const state = drag.current;
    if (!state || event.pointerId !== state.pointerId) return;
    state.lastX = event.clientX;
    state.lastY = event.clientY;
    if (!state.active) {
      if (Math.hypot(state.lastX - state.startX, state.lastY - state.startY) < threshold) return;
      state.active = true;
      state.elements[state.from]!.classList.add("is-dragging");
      document.body.classList.add("ui-sorting");
      setDraggingKey(state.key);
    }
    update(state);
    if (!state.frame && latest.current.axis !== "x") state.frame = requestAnimationFrame(autoScroll);
  }

  function onCancel(event: globalThis.PointerEvent) {
    const state = drag.current;
    if (!state || event.pointerId !== state.pointerId) return;
    cleanup(state);
    reset(state);
  }

  function onUp(event: globalThis.PointerEvent) {
    const state = drag.current;
    if (!state || event.pointerId !== state.pointerId) return;
    cleanup(state);
    if (!state.active) return;
    const { from, over } = state;
    const finish = () => {
      const item = latest.current.items[from];
      if (over !== from) flushSync(() => latest.current.onReorder(from, over));
      reset(state);
      if (item !== undefined && over !== from) announce(item, over);
    };
    if (over === from || reducedMotion()) {
      if (over === from) state.elements[from]!.style.transform = "";
      return finish();
    }
    const { final } = offsets(state, over);
    const dragged = state.elements[from]!;
    dragged.classList.add("is-settling");
    dragged.style.transform = `translate3d(${final.x}px, ${final.y}px, 0)`;
    window.setTimeout(() => { dragged.classList.remove("is-settling"); finish(); }, 160);
  }

  function itemProps(item: T, index: number) {
    const key = getKey(item);
    return {
      ref: (element: HTMLElement | null) => {
        if (element) elements.current.set(key, element);
        else elements.current.delete(key);
      },
      "data-sortable-item": "",
      "data-index": index,
      className: "ui-sortable-item" + (draggingKey === key ? " is-dragging" : ""),
    };
  }

  function handleProps(item: T, index: number): DragHandleProps {
    const key = getKey(item);
    return {
      ref: element => {
        if (element) handles.current.set(key, element);
        else handles.current.delete(key);
      },
      disabled,
      "aria-label": t("ui.sortable.handle").replace("{label}", label(item)),
      "aria-describedby": instructionsId,
      onKeyDown: event => {
        const { axis: mode, items: list } = latest.current;
        const back = event.key === "ArrowUp" && mode !== "x" || event.key === "ArrowLeft" && mode !== "y";
        const forward = event.key === "ArrowDown" && mode !== "x" || event.key === "ArrowRight" && mode !== "y";
        const delta = back ? -1 : forward ? 1 : event.key === "Home" ? -index : event.key === "End" ? list.length - 1 - index : 0;
        if (!delta) return;
        event.preventDefault();
        move(index, delta);
      },
      onPointerDown: event => {
        if (disabled || drag.current || (event.pointerType === "mouse" && event.button !== 0)) return;
        event.preventDefault();
        const { items: list, getKey: keyOf } = latest.current;
        const ordered = list.map(entry => elements.current.get(keyOf(entry))).filter((e): e is HTMLElement => !!e);
        if (ordered.length !== list.length) return;
        const handle = event.currentTarget;
        try { handle.setPointerCapture(event.pointerId); } catch { /* window listeners still track the pointer */ }
        const scroller = scrollParent(ordered[index] ?? null);
        drag.current = {
          key, from: index, over: index, pointerId: event.pointerId, handle,
          startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastY: event.clientY,
          active: false, elements: ordered, rects: ordered.map(element => element.getBoundingClientRect()),
          scroller, scrollStart: scroller?.scrollTop ?? 0, frame: 0,
          listeners: { move: onMove, up: onUp, cancel: onCancel },
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onCancel);
      },
    };
  }

  useEffect(() => () => {
    const state = drag.current;
    if (state) cleanup(state);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const status = <>
    <span id={instructionsId} hidden>{t("ui.sortable.instructions")}</span>
    <span className="sr-only" aria-live="assertive">{announcement}</span>
  </>;

  return { itemProps, handleProps, move, draggingKey, status };
}

/** The visible grip. Spread `handleProps(item, index)` onto it. */
export const DragHandle = /* @__PURE__ */ forwardRef<HTMLButtonElement, Omit<DragHandleProps, "ref"> & { className?: string }>(
  function DragHandle({ className, ...props }, ref) {
    return <button ref={ref} type="button" className={"ui-button ui-ghost ui-icon-button ui-drag-handle" + (className ? " " + className : "")}
      title={props["aria-label"]} {...props}><Icon name="drag-handle" /></button>;
  });

export interface SortableProps<T> extends SortableOptions<T> {
  renderItem: (item: T, state: { index: number; handle: DragHandleProps; dragging: boolean; move: (delta: number) => void }) => ReactNode;
  as?: "ul" | "ol" | "div";
  className?: string;
  itemClassName?: string;
  style?: CSSProperties;
  "aria-label"?: string;
}

export function Sortable<T>({ renderItem, as: Tag = "ul", className, itemClassName, style, "aria-label": ariaLabel, ...options }: SortableProps<T>) {
  const sortable = useSortable(options);
  const Item = Tag === "div" ? "div" : "li";
  return <>
    <Tag className={"ui-sortable" + (options.axis === "grid" ? " is-grid" : options.axis === "x" ? " is-row" : "") + (className ? " " + className : "")}
      style={style} aria-label={ariaLabel}>
      {options.items.map((item, index) => {
        const props = sortable.itemProps(item, index);
        const key = options.getKey(item);
        return <Item key={key} {...props} className={props.className + (itemClassName ? " " + itemClassName : "")}>
          {renderItem(item, {
            index, handle: sortable.handleProps(item, index), dragging: sortable.draggingKey === key,
            move: delta => sortable.move(index, delta),
          })}
        </Item>;
      })}
    </Tag>
    {sortable.status}
  </>;
}
