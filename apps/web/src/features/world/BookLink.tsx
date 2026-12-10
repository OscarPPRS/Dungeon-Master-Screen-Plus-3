import { lazy, Suspense, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { referenceUrl } from "./mentions.js";

const BookSheet = lazy(() => import("../reference/BookSheet.js"));

/**
 * A book reference (`5e:` mention, `{@spell …}` tag, NPC spell) that opens the entry in a side sheet without
 * leaving the page. Modified clicks keep the plain link to the reference page.
 */
export function BookLink({ reference, label, table = false, className = "world-chip", children }: {
  reference: string; label: string; table?: boolean; className?: string; children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <a className={className} href={referenceUrl(reference, table)} data-book-ref={reference} onClick={event => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      setOpen(true);
    }}>{children ?? label}</a>
    {open && createPortal(<Suspense fallback={null}>
      <BookSheet reference={reference} label={label} table={table} close={() => setOpen(false)} />
    </Suspense>, document.body)}
  </>;
}

/** Book ref from a reference URL produced by `referenceUrl`, or undefined for any other link. */
export function referenceFromHref(href: string | undefined) {
  if (!href || !/^\/(table|manage)\/reference\?/.test(href)) return undefined;
  return new URLSearchParams(href.slice(href.indexOf("?") + 1)).get("ref") ?? undefined;
}

/** Readable name from a book ref slug (`spell/fire-bolt|phb` → "Fire Bolt") when the record is not loaded. */
export function refLabel(ref: string) {
  const slug = ref.slice(ref.indexOf("/") + 1, ref.includes("|") ? ref.indexOf("|") : undefined);
  return slug.replace(/-/g, " ").replace(/\b\p{L}/gu, letter => letter.toUpperCase()) || ref;
}
