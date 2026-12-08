import { useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useNavigationType, useSearchParams } from "react-router-dom";
import { ROUTES, type BookKind, type BookRecord } from "@dmsp/shared";
import { useBookRequest } from "./useBookRequest.js";
import { t } from "../../core/i18n.js";
import { BookView } from "./BookView.js";
import "./reference.css";

type Summary = Pick<BookRecord, "ref" | "kind" | "name" | "source" | "facets">;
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
  if (kind === "item" && typeof facets.rarity === "string") return facets.rarity;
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

export function ManageReference() {
  return <ReferencePage table={false} />;
}

export function TableReference() {
  return <ReferencePage table />;
}

function ReferencePage({ table }: { table: boolean }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const recordHeading = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const lastTrigger = useRef<HTMLElement | null>(null);
  const [offset, setOffset] = useState(0);
  const browser = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState(filters[0]!);
  const ref = params.get("ref");
  const heading = params.get("heading");
  const browse = !table || Boolean(query.trim()) || filter.kinds.length > 0;
  const searchParams = new URLSearchParams({ q: query.trim(), limit: "50", offset: String(offset) });
  if (filter.kinds.length) searchParams.set("kind", filter.kinds.join(","));
  const search = useBookRequest<{ items: Summary[]; hasMore: boolean }>(browse ? `${ROUTES.book}/search?${searchParams}` : null, 180);
  const quick = useBookRequest<Quick>(table ? ROUTES.book + "/quick" : null);
  const detail = useBookRequest<BookRecord>(ref
    ? `${ROUTES.book}/record?${new URLSearchParams({ ref })}` : null);
  const record = detail?.data;
  const subsection = heading && record ? findHeading(record.raw, heading) : undefined;
  const view = record && subsection && heading
    ? { ...record, name: heading, raw: { entries: subsection.entries ?? subsection.items ?? subsection.entry } }
    : record;

  useLayoutEffect(() => {
    if (navigationType === "POP" && lastTrigger.current?.isConnected && !ref) {
      lastTrigger.current.focus();
    } else if (ref) {
      recordHeading.current?.focus();
    } else if (navigationType !== "POP") {
      searchInput.current?.focus();
    }
  }, [location.key, navigationType, ref]);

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
    setOffset(nextOffset);
    browser.current?.scrollTo({ top: 0 });
  }

  function renderQuick(title: string, links: QuickLink[]) {
    if (!links.length) return null;
    return <section>
      <h2>{title}</h2>
      <div className="reference-quick">
        {links.map(link => <button key={link.heading ?? link.ref} type="button"
          aria-current={link.ref === ref && (link.heading ?? null) === heading ? "true" : undefined}
          onClick={() => showRecord(link.ref, link.heading)}>{link.name}</button>)}
      </div>
    </section>;
  }

  return (
    <section className={`reference${table ? " reference-table" : ""}`}>
      <h1>{t("nav.reference")}</h1>
      <div className="reference-layout">
        <div className="reference-browser" ref={browser}>
          <label htmlFor="reference-query">{t("reference.search")}</label>
          <input ref={searchInput} id="reference-query" type="search" value={query} maxLength={256}
            autoComplete="off" onChange={event => { setQuery(event.target.value); setOffset(0); }} />
          <div className="reference-filters" role="group" aria-label={t("reference.filters")}>
            {filters.map(choice => <button type="button" key={choice.label} aria-pressed={choice === filter}
              onClick={() => { setFilter(choice); setOffset(0); }}>{t(`reference.${choice.label}`)}</button>)}
          </div>
          {browse && <section aria-label={t("reference.results")}>
            {search?.error ? <p role="alert">{search.error}</p>
              : !search?.data ? <p role="status">{t("reference.loading")}</p>
              : !search.data.items.length ? <p role="status">{t("reference.noResults")}</p>
              : <ul className="reference-results">
                {search.data.items.map(item => {
                  const keyFacet = facet(item);
                  return <li key={item.ref}>
                    <button type="button" aria-current={ref === item.ref && !heading ? "true" : undefined}
                      onClick={() => showRecord(item.ref)}>
                      <strong>{item.name}</strong>
                      <span className="reference-meta">
                        {t(`reference.kind.${item.kind}`)} · {item.source}{keyFacet && ` · ${keyFacet}`}
                      </span>
                    </button>
                  </li>;
                })}
              </ul>}
            {(offset > 0 || search?.data?.hasMore) && <div className="reference-filters">
              <button type="button" disabled={offset === 0} onClick={() => showResults(offset - 50)}>{t("reference.previous")}</button>
              <span>{t("reference.page")} {offset / 50 + 1}</span>
              <button type="button" disabled={!search?.data?.hasMore} onClick={() => showResults(offset + 50)}>{t("reference.next")}</button>
            </div>}
          </section>}
          {table && !browse && (quick?.error ? <p role="alert">{quick.error}</p>
            : !quick?.data ? <p role="status">{t("reference.loading")}</p>
            : <>
              {renderQuick(t("reference.conditions"), quick.data.conditions)}
              {renderQuick(t("reference.quickRules"), quick.data.rules)}
              {!quick.data.conditions.length && !quick.data.rules.length && <p>{t("reference.noQuick")}</p>}
            </>)}
        </div>
        <section className="reference-detail" aria-label={t("reference.detail")} key={`${ref}:${heading}`}
          hidden={table && !ref}
          onKeyDown={event => {
            if (ref && event.key === "Escape") {
              event.preventDefault();
              back();
            }
          }}>
          {ref && <h2 className="reference-reading-label" ref={recordHeading} tabIndex={-1}>{t("reference.detail")}</h2>}
          {ref && <div className="reference-filters">
            <button type="button" onClick={back}>
              {t(location.state?.fromRecord ? "reference.backToRecord" : "reference.close")}
            </button>
            {subsection && <button type="button" onClick={() => showRecord(ref, undefined, true)}>{t("reference.fullChapter")}</button>}
          </div>}
          {detail?.error ? <p role="alert">{detail.error}</p>
            : view ? <BookView record={view} onRef={target => showRecord(target, undefined, true)} />
            : <p role="status">{t(ref ? "reference.loading" : "reference.selectRecord")}</p>}
        </section>
      </div>
    </section>
  );
}
