/**
 * Drag to re-parent tree rows with Pointer Events. A mouse drag starts after a few pixels; touch and pen start
 * after a long press, so a normal swipe still scrolls (the browser cancels the pending press when it scrolls).
 * Rows carry `data-tree-id`; hit testing uses elementFromPoint, and only target changes re-render.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

export interface DropHover {
  /** Resolved drop target id (may be the row's parent). */
  target: string | null;
  ok: boolean;
  /** The target is where the entry already is: neither valid nor an error. */
  same?: boolean;
}

interface DragOptions {
  container: RefObject<HTMLElement | null>;
  /** Resolves the row under the pointer into a drop target. */
  resolve: (dragged: string, row: string) => DropHover;
  onDrop: (dragged: string, target: string) => void;
  /** Called after hovering a collapsed branch for a moment. */
  onLinger: (row: string) => void;
  label: (dragged: string) => string;
}

interface DragState {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  press: number;
  linger: number;
  lingerRow: string | null;
  frame: number;
  ghost: HTMLElement | null;
  hover: DropHover;
  /** Listener references from the render that started the drag, so cleanup removes exactly those. */
  listeners: { move: (event: PointerEvent) => void; up: (event: PointerEvent) => void; cancel: (event: PointerEvent) => void; key: (event: KeyboardEvent) => void };
}

const longPress = 450;
const slop = { mouse: 5, touch: 10 };
const edge = 56;

function scroller(element: HTMLElement | null): HTMLElement {
  for (let node = element; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return document.scrollingElement as HTMLElement;
}

export function useTreeDrag(options: DragOptions) {
  const latest = useRef(options);
  latest.current = options;
  const drag = useRef<DragState | null>(null);
  const suppressClick = useRef(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [hover, setHover] = useState<DropHover>({ target: null, ok: false });

  function cleanup() {
    const state = drag.current;
    if (!state) return;
    window.clearTimeout(state.press);
    window.clearTimeout(state.linger);
    cancelAnimationFrame(state.frame);
    state.ghost?.remove();
    window.removeEventListener("pointermove", state.listeners.move);
    window.removeEventListener("pointerup", state.listeners.up);
    window.removeEventListener("pointercancel", state.listeners.cancel);
    window.removeEventListener("keydown", state.listeners.key, true);
    document.body.classList.remove("tree-dragging");
    drag.current = null;
    setDragging(null);
    setHover({ target: null, ok: false });
  }

  function activate() {
    const state = drag.current;
    if (!state || state.active) return;
    state.active = true;
    const ghost = document.createElement("div");
    ghost.className = "tree-ghost";
    ghost.textContent = latest.current.label(state.id);
    document.body.append(ghost);
    state.ghost = ghost;
    document.body.classList.add("tree-dragging");
    navigator.vibrate?.(12);
    setDragging(state.id);
    track();
  }

  function track() {
    const state = drag.current;
    if (!state?.active) return;
    if (state.ghost) state.ghost.style.transform = `translate3d(${state.x + 14}px, ${state.y + 10}px, 0)`;
    const row = (document.elementFromPoint(state.x, state.y) as HTMLElement | null)?.closest<HTMLElement>("[data-tree-id]");
    const id = row && latest.current.container.current?.contains(row) ? row.dataset.treeId! : null;
    const next = id ? latest.current.resolve(state.id, id) : { target: null, ok: false };
    if (next.target !== state.hover.target || next.ok !== state.hover.ok || next.same !== state.hover.same) {
      state.hover = next;
      state.ghost?.classList.toggle("is-invalid", !!next.target && !next.ok && !next.same);
      setHover(next);
    }
    if (id !== state.lingerRow) {
      window.clearTimeout(state.linger);
      state.lingerRow = id;
      if (id) state.linger = window.setTimeout(() => latest.current.onLinger(id), 650);
    }
    autoScroll();
  }

  function autoScroll() {
    const state = drag.current;
    if (!state?.active || state.frame) return;
    const area = scroller(latest.current.container.current);
    const rect = area === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : area.getBoundingClientRect();
    const box = { top: rect.top, bottom: rect.bottom };
    // A sticky toolbar covers the top of the scroller: scroll up from its bottom edge instead.
    const sticky = document.querySelector("[data-tree-sticky]")?.getBoundingClientRect();
    if (sticky && sticky.bottom > box.top && sticky.bottom < box.bottom) box.top = sticky.bottom;
    // Faster the deeper the pointer is in the edge band, so hovering a row near the edge stays controllable.
    const depth = state.y < box.top + edge ? state.y - box.top - edge : state.y > box.bottom - edge ? state.y - box.bottom + edge : 0;
    const speed = Math.round(depth / 4);
    if (!speed) return;
    state.frame = requestAnimationFrame(() => {
      state.frame = 0;
      area.scrollTop += speed;
      track();
    });
  }

  function onMove(event: PointerEvent) {
    const state = drag.current;
    if (!state || event.pointerId !== state.pointerId) return;
    state.x = event.clientX;
    state.y = event.clientY;
    if (!state.active) {
      const distance = Math.hypot(state.x - state.startX, state.y - state.startY);
      if (event.pointerType === "mouse") {
        if (distance > slop.mouse) activate();
      } else if (distance > slop.touch) cleanup(); // the finger is scrolling, not pressing
      return;
    }
    track();
  }

  function onUp(event: PointerEvent) {
    const state = drag.current;
    if (!state || event.pointerId !== state.pointerId) return;
    if (state.active) {
      suppressClick.current = true;
      window.setTimeout(() => { suppressClick.current = false; }, 0);
      const { target, ok } = state.hover;
      const id = state.id;
      cleanup();
      if (target && ok) latest.current.onDrop(id, target);
      return;
    }
    cleanup();
  }

  function onCancel(event: PointerEvent) {
    if (drag.current && event.pointerId === drag.current.pointerId) cleanup();
  }

  function onKey(event: KeyboardEvent) {
    if (event.key !== "Escape" || !drag.current?.active) return;
    event.preventDefault();
    event.stopPropagation();
    cleanup();
  }

  // Registered as soon as the tree mounts, non-passive so the browser waits for it: once a drag is active,
  // touch stops scrolling. (Listeners added mid-gesture would come too late.)
  const attached = useRef<{ element: HTMLElement; detach: () => void } | null>(null);
  const attach = useCallback((element: HTMLElement | null) => {
    if (attached.current?.element === element) return;
    attached.current?.detach();
    attached.current = null;
    if (!element) return;
    const blockScroll = (event: TouchEvent) => { if (drag.current?.active && event.cancelable) event.preventDefault(); };
    const blockMenu = (event: Event) => { if (drag.current) event.preventDefault(); };
    element.addEventListener("touchmove", blockScroll, { passive: false });
    element.addEventListener("contextmenu", blockMenu);
    attached.current = { element, detach: () => {
      element.removeEventListener("touchmove", blockScroll);
      element.removeEventListener("contextmenu", blockMenu);
    } };
  }, []);
  useEffect(() => () => {
    attached.current?.detach();
    cleanup();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function onPointerDown(event: ReactPointerEvent<HTMLElement>, id: string) {
    if (drag.current || !event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
    if ((event.target as HTMLElement).closest("button, a, input")) return;
    drag.current = {
      id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
      active: false, press: 0, linger: 0, lingerRow: null, frame: 0, ghost: null, hover: { target: null, ok: false },
      listeners: { move: onMove, up: onUp, cancel: onCancel, key: onKey },
    };
    if (event.pointerType !== "mouse") drag.current.press = window.setTimeout(activate, longPress);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
  }

  return {
    dragging, hover, onPointerDown, attach,
    /** True right after a drag ends, so the row's click does not also open it. */
    consumeClick: () => suppressClick.current,
  };
}
