import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { LinkedRecord } from "../reference/LinkedRecord.js";
import { t } from "../../core/i18n.js";
import { atlasText } from "./atlas-text.js";

import { IconButton } from "../../core/ui/index.js";
import { SheetResize } from "../../core/ui/SheetResize.js";

type Card = { reference: string; label: string; trigger: HTMLElement | null };

export function AtlasPanel({ title, children, close, table }: {
  title: string;
  children: ReactNode;
  close: () => void;
  table: boolean;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const card = cards.at(-1);
  const previousTitle = cards.at(-2)?.label ?? title;

  useLayoutEffect(() => {
    const dialog = panel.current!;
    const narrow = matchMedia("(orientation: portrait), (max-width: 760px)");
    function place() {
      const focused = dialog.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
      dialog.close();
      if (narrow.matches) dialog.showModal();
      else dialog.show();
      (focused ?? titleRef.current)?.focus({ preventScroll: true });
    }
    place();
    narrow.addEventListener("change", place);
    return () => {
      narrow.removeEventListener("change", place);
      dialog.close();
    };
  }, []);

  useLayoutEffect(() => {
    const target = restore.current?.isConnected ? restore.current : titleRef.current;
    target?.focus({ preventScroll: true });
    restore.current = null;
  }, [cards]);

  function back() {
    if (!card) {
      close();
      return;
    }
    restore.current = card.trigger;
    setCards(cards.slice(0, -1));
  }

  function open(reference: string, label: string, trigger: HTMLElement | null = panel.current!.querySelector(":focus")) {
    if (reference !== card?.reference) setCards([...cards, { reference, label, trigger }]);
  }

  function followReference(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = (event.target as Element).closest("a[href]") as HTMLAnchorElement | null;
    if (!link || link.target || link.origin !== window.location.origin || link.pathname !== "/table/reference") return;
    const reference = new URLSearchParams(link.search).get("ref");
    if (!reference) return;
    event.preventDefault();
    open(reference, link.textContent?.trim() || t("reference.detail"), link);
  }

  return <dialog ref={panel} className="atlas-panel anim-slide-end" aria-labelledby="atlas-panel-title"
    onCancel={event => { event.preventDefault(); back(); }}
    onKeyDown={event => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        back();
      }
    }}>
    <header>
      <h2 id="atlas-panel-title" tabIndex={-1} ref={titleRef}>{card?.label ?? title}</h2>
      <IconButton icon={card ? "back" : "close"} onClick={back}
        label={card ? atlasText("backToEntry", previousTitle) : atlasText("backToMap")} />
    </header>
    <div className="atlas-panel-scroll" hidden={!!card} onClickCapture={followReference}>{children}</div>
    {cards.map(({ reference }, index) => <div key={index} className="atlas-panel-scroll reference-linked"
      hidden={index !== cards.length - 1}>
      <LinkedRecord reference={reference} onRef={open} />
    </div>)}
    <SheetResize sheet={panel} mode={table ? "table" : "manage"} name="atlas" height />
  </dialog>;
}
