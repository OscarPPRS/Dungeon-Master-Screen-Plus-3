import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useLocation, useNavigate, useNavigationType, useSearchParams } from "react-router-dom";
import { ROUTES, type BookKind, type BookRecord } from "@dmsp/shared";
import { useBookRequest } from "./useBookRequest.js";
import { t } from "../../core/i18n.js";
import { BookView } from "./BookView.js";
import { CheatSheet } from "./CheatSheet.js";
import { Button, CardGrid, Chip, EmptyState, Icon, IconButton, PageHeader, Skeleton } from "../../core/ui/index.js";
import { DiceScope } from "./dice/index.js";
import { chapterHeadings } from "./contents.js";
import "./reference.css";

type Summary = Pick<BookRecord, "ref" | "kind" | "name" | "source" | "facets">;
type SearchItem = Summary & { alternatives?: Summary[]; alias?: string; heading?: string };
type QuickLink = { ref: string; name: string; heading?: string };
type Quick = { conditions: QuickLink[]; rules: QuickLink[] };

const filters: Array<{ label: "all" | "creatures" | "items" | "spells" | "conditions" | "rules" | "books"; kinds: BookKind[] }> = [
  { label: "all", kinds: [] },
  { label: "creatures", kinds: ["creature"] },
  { label: "items", kinds: ["item"] },
  { label: "spells", kinds: ["spell"] },
  { label: "conditions", kinds: ["condition"] },
  { label: "rules", kinds: ["rule", "action", "sense", "skill", "section"] },
  { label: "books", kinds: ["book", "adventure", "section"] },
];

function facet({ kind, facets }: Summary) {
  if (kind === "creature" && typeof facets.cr === "number") {
    const fractions: Record<number, string> = { 0.125: "1/8", 0.25: "1/4", 0.5: "1/2" };
    return `${t("reference.cr")} ${fractions[facets.cr] ?? facets.cr}`;
  }
  if (kind === "item" && typeof facets.rarity === "string") {
    const rarity = facets.rarity.toLowerCase();
    if (rarity === "common" || rarity === "uncommon" || rarity === "rare" || rarity === "very rare" ||
      rarity === "legendary" || rarity === "artifact") return t(`reference.rarity.${rarity}`);
    return facets.rarity;
  }
  if (kind === "spell" && typeof facets.level === "number") {
    return facets.level === 0 ? t("reference.cantrip") : `${t("reference.level")} ${facets.level}`;
  }
}

function findHeading(value: unknown, heading: string): Record<string, unknown> | undefined {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const match = findHeading(entry, heading);
      if (match) return match;
    }
  } else if (value && typeof value === "object") {
    const entry = value as Record<string, unknown>;
    if (typeof entry.name === "string" && entry.name.toLowerCase() === heading.toLowerCase()) return entry;
    return findHeading(entry.entries, heading) ?? findHeading(entry.items, heading);
  }
}

function readLinks(list: "recent" | "pinned"): QuickLink[] {
  try { return JSON.parse(localStorage.getItem("dmsp.reference." + list) ?? "[]"); }
  catch { return []; }
}

function writeLinks(list: "recent" | "pinned", links: QuickLink[]) {
  try { localStorage.setItem("dmsp.reference." + list, JSON.stringify(links)); }
  catch { /* The current session can still show them. */ }
}

type Reading = { progress: number; canGoUp: boolean };

/**
 * Scroll position of the record panel, read in the component that shows it: scrolling a long chapter
 * re-renders only the progress bar and the back-to-top button, never ReferencePage or BookView.
 */
function useReading(panel: RefObject<HTMLElement | null>): Reading {
  const [reading, setReading] = useState<Reading>({ progress: 0, canGoUp: false });
  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const { scrollHeight, scrollTop, clientHeight } = element;
      const progress = scrollTop / Math.max(1, scrollHeight - clientHeight);
      const canGoUp = scrollTop > 2 * clientHeight;
      setReading(previous => previous.progress === progress && previous.canGoUp === canGoUp ? previous : { progress, canGoUp });
    };
    const scrolled = () => { if (!frame) frame = requestAnimationFrame(measure); };
    element.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      element.removeEventListener("scroll", scrolled);
      cancelAnimationFrame(frame);
    };
  }, [panel]);
  return reading;
}

function ReadingProgress({ panel }: { panel: RefObject<HTMLElement | null> }) {
  const { progress } = useReading(panel);
  return <progress className="reference-progress" max={1} value={progress} aria-label={t("reference.progress")} />;
}

function BackToTop({ panel }: { panel: RefObject<HTMLElement | null> }) {
  const { canGoUp } = useReading(panel);
  return canGoUp ? <IconButton className="reference-top" icon="chevron-up"
    label={t("reference.top")} onClick={() => panel.current?.scrollTo({ top: 0 })} /> : null;
}

export function ManageReference() {
  return <DiceScope><ReferencePage table={false} /></DiceScope>;
}

export function TableReference() {
  return <DiceScope><ReferencePage table /></DiceScope>;
}

function ReferencePage({ table }: { table: boolean }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const detailPanel = useRef<HTMLElement>(null);
  const recordHeading = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const lastTrigger = useRef<HTMLElement | null>(null);
  const page = Number(params.get("page"));
  const offset = Number.isSafeInteger(page) && page > 1 && page <= 100000 ? (page - 1) * 50 : 0;
  const browser = useRef<HTMLDivElement>(null);
  const query = params.get("q")?.slice(0, 256) ?? "";
  const filter = filters.find(entry => entry.label === params.get("kind")) ?? filters[0]!;
  const [recent, setRecent] = useState(() => readLinks("recent"));
  const [pinned, setPinned] = useState(() => readLinks("pinned"));
  const ref = params.get("ref");
  const heading = params.get("heading");
  const browse = Boolean(query.trim()) || filter.kinds.length > 0;
  const searchParams = new URLSearchParams({ q: query.trim(), limit: "50", offset: String(offset), group: "name" });
  if (filter.kinds.length) searchParams.set("kind", filter.kinds.join(","));
  const search = useBookRequest<{ items: SearchItem[]; hasMore: boolean }>(browse ? `${ROUTES.book}/search?${searchParams}` : null, 180, true);
  const quick = useBookRequest<Quick>(browse ? null : ROUTES.book + "/quick");
  const detail = useBookRequest<BookRecord>(ref
    ? `${ROUTES.book}/record?${new URLSearchParams({ ref })}` : null);
  const available = useBookRequest<{ records: number; omitted: number }>(
    table ? ROUTES.book + "/availability" : null)?.data;
  const record = detail?.data;
  // Chapter headings and the shown subsection only change with the record or heading.
  const contents = useMemo(() => record?.kind === "section"
    ? chapterHeadings((record.raw as Record<string, unknown>)?.entries) : [], [record]);
  const subsection = useMemo(() => heading && record ? findHeading(record.raw, heading) : undefined, [record, heading]);
  const view = useMemo(() => record && subsection && heading
    ? { ...record, name: heading, raw: { entries: subsection.entries ?? subsection.items ?? subsection.entry } }
    : record, [record, subsection, heading]);

  useEffect(() => {
    if (!record) return;
    setRecent(previous => {
      const next = [{ ref: record.ref, name: record.name }, ...previous.filter(link => link.ref !== record.ref)].slice(0, 8);
      writeLinks("recent", next);
      return next;
    });
  }, [record]);

  useLayoutEffect(() => {
    if (ref) recordHeading.current?.focus();
  }, [ref, heading]);

  useLayoutEffect(() => {
    if (ref) return;
    if (navigationType === "POP" && lastTrigger.current?.isConnected) {
      lastTrigger.current.focus();
    } else if (navigationType !== "POP" && document.activeElement === document.body) {
      searchInput.current?.focus();
    }
  }, [location.key, navigationType, ref]);

  const isPinned = (link: QuickLink) => link.ref === ref && (link.heading ?? null) === (subsection ? heading : null);
  const pinnedHere = pinned.some(isPinned);
  function togglePin() {
    if (!view || !ref) return;
    const next = pinnedHere ? pinned.filter(link => !isPinned(link))
      : [...pinned, { ref, name: view.name, ...(subsection && heading ? { heading } : {}) }];
    setPinned(next);
    writeLinks("pinned", next);
  }

  function back() {
    if (location.state?.fromRecord || location.state?.fromBrowser) navigate(-1);
    else showRecord(null);
  }

  function showRecord(nextRef: string | null, nextHeading?: string, fromRecord = false) {
    const next = new URLSearchParams(params);
    if (nextRef) next.set("ref", nextRef);
    else next.delete("ref");
    if (nextHeading) next.set("heading", nextHeading);
    else next.delete("heading");
    if (next.toString() === params.toString()) return;
    if (nextRef && !fromRecord) lastTrigger.current = document.activeElement as HTMLElement | null;
    setParams(next, { state: { fromRecord, fromBrowser: Boolean(nextRef && !fromRecord) } });
  }

  function showResults(nextOffset: number) {
    updateSearch({ page: nextOffset ? String(nextOffset / 50 + 1) : "" });
    browser.current?.scrollTo({ top: 0 });
  }

  function updateSearch(values: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (table && ref && ("q" in values || "kind" in values)) {
      next.delete("ref");
      next.delete("heading");
    }
    setParams(next, { replace: true, state: location.state });
  }

  function renderQuick(title: string, links: QuickLink[]) {
    if (!links.length) return null;
    return <section>
      <h2>{title}</h2>
      <CardGrid className="reference-quick" min="9rem">
        {links.map(link => <button key={link.ref + (link.heading ?? "")} type="button"
          aria-current={link.ref === ref && (link.heading ?? null) === heading ? "true" : undefined}
          onClick={() => showRecord(link.ref, link.heading)}>{link.name}</button>)}
      </CardGrid>
    </section>;
  }

  return (
    <section className={`reference${table ? " reference-table" : ""}`}>
      {!table && <PageHeader title={t("nav.reference")} />}
      <div className="reference-layout" data-reading={table && !!ref}>
        <div className="reference-browser" ref={browser}>
          <div className="reference-search-bar">
            <label className="sr-only" htmlFor="reference-query">{t("reference.search")}</label>
            <div className="reference-query">
              <Icon name="search" />
              <input ref={searchInput} id="reference-query" type="search" value={query} maxLength={256}
                placeholder={t("reference.search")} autoComplete="off"
                onChange={event => updateSearch({ q: event.target.value, page: "" })} />
              {query && <IconButton icon="close" label={t("reference.clearSearch")} onClick={() => {
                updateSearch({ q: "", page: "" });
                searchInput.current?.focus();
              }} />}
            </div>
            <div className="reference-filters reference-filter-strip" role="group" aria-label={t("reference.filters")}>
              {filters.map(choice => <Chip key={choice.label} selected={choice === filter}
                onClick={() => updateSearch({ kind: choice === filters[0] ? "" : choice.label, page: "" })}>
                {t(`reference.${choice.label}`)}</Chip>)}
            </div>
          </div>
          {table && available && (!available.records || available.omitted > 0) && <p className="reference-meta">
            {!available.records ? t("reference.offlineEmpty")
              : t("reference.offlineOmitted").replace("{count}", String(available.omitted))}
          </p>}
          {browse && (!table || !ref) && <section aria-label={t("reference.results")} aria-busy={!search || search.stale}
            className={search?.stale ? "reference-stale" : undefined}>
            {search?.error ? <EmptyState compact title={search.error} icon="warning" />
              : !search?.data ? <Skeleton />
              : !search.data.items.length ? <EmptyState compact title={t("reference.noResults")} icon="search" />
              : <CardGrid as="ul" view="list" animate={false} className="reference-results">
                {search.data.items.map(item => {
                  const keyFacet = facet(item);
                  return <li key={item.ref}>
                    <Button aria-current={ref === item.ref && !heading ? "true" : undefined} onClick={() => showRecord(item.ref, item.heading)}>
                      <strong>{item.heading ?? item.name}</strong>
                      {item.alias && <span className="reference-meta">{item.alias}</span>}
                      <span className="reference-meta">{t(`reference.kind.${item.kind}`)}, {item.source}{keyFacet && `, ${keyFacet}`}</span>
                    </Button>
                    {!!item.alternatives?.length && <details className="reference-sources">
                      <summary>{t("reference.sources").replace("{count}", String(new Set(item.alternatives.map(other => other.source)).size))}</summary>
                      {item.alternatives.map(other => <Chip key={other.ref} selected={ref === other.ref}
                        onClick={() => showRecord(other.ref, item.heading)}>{other.source}, {t(`reference.kind.${other.kind}`)}</Chip>)}
                    </details>}
                  </li>;
                })}
              </CardGrid>}
            {(offset > 0 || search?.data?.hasMore) && <div className="reference-filters">
              <button type="button" disabled={offset === 0} onClick={() => showResults(offset - 50)}>{t("reference.previous")}</button>
              <span>{t("reference.page")} {offset / 50 + 1}</span>
              <button type="button" disabled={search?.stale || !search?.data?.hasMore} onClick={() => showResults(offset + 50)}>{t("reference.next")}</button>
            </div>}
          </section>}
          {!browse && (!table || !ref) && renderQuick(t("reference.pinned"), pinned)}
          {!browse && !table && renderQuick(t("reference.recent"), recent)}
          {!browse && (!table || !ref) && (quick?.error ? <EmptyState compact title={quick.error} icon="warning" />
            : !quick?.data ? <Skeleton />
            : <>
              {renderQuick(t("reference.conditions"), quick.data.conditions)}
              {renderQuick(t("reference.quickRules"), quick.data.rules)}
              {table && <CheatSheet />}
              {!quick.data.conditions.length && !quick.data.rules.length && <p>{t("reference.noQuick")}</p>}
            </>)}
        </div>
        <section className="reference-detail" aria-label={t("reference.detail")} key={`${ref}:${heading}`}
          ref={detailPanel}
          hidden={table && !ref}
          onKeyDown={event => {
            if (ref && event.key === "Escape") {
              event.preventDefault();
              back();
            }
          }}>
          {ref && <h2 className="sr-only" ref={recordHeading} tabIndex={-1}>{t("reference.detail")}</h2>}
          {ref && <div className="reference-filters reference-record-tools">
            <IconButton icon="back" label={t("reference.back")} onClick={back} />
            {view && <strong className="reference-record-title" aria-hidden="true">{view.name}</strong>}
            {view && <IconButton className="reference-pin" icon={pinnedHere ? "star-off" : "star"} aria-pressed={pinnedHere}
              label={t(pinnedHere ? "reference.unpin" : "reference.pin")} onClick={togglePin} />}
            {!!contents.length && <select aria-label={t("reference.contents")} value={heading ?? ""}
              onChange={event => showRecord(ref, event.target.value || undefined, true)}>
              <option value="">{t("reference.contents")}</option>
              {contents.map(({ name, depth }) => <option key={name} value={name}>{" ".repeat(depth) + name}</option>)}
            </select>}
            {!!contents.length && <ReadingProgress panel={detailPanel} />}
            {subsection && <button type="button" onClick={() => showRecord(ref, undefined, true)}>{t("reference.fullChapter")}</button>}
          </div>}
          {detail?.error ? <p role="alert">{detail.error}</p>
            : view ? <BookView record={view} onRef={target => showRecord(target, undefined, true)} />
            : ref ? <Skeleton /> : <CheatSheet />}
          {!!contents.length && <BackToTop panel={detailPanel} />}
        </section>
      </div>
    </section>
  );
}
