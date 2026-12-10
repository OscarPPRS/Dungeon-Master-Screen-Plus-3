import { lazy, Suspense, useId, useRef, useState, useSyncExternalStore } from "react";
import { ROUTES, formatCombatLink, type BookRecord, type Entity, type Page } from "@dmsp/shared";
import type { Encounter } from "../combat/model.js";
import { useBookRequest } from "../reference/useBookRequest.js";
import { Icon, IconButton, entityIcon } from "../../core/ui/index.js";
import { EntityPicker } from "./EntityPicker.js";
import { TableEmbedPicker } from "./TableEmbedPicker.js";
import { t } from "../../core/i18n.js";
import { RequestStatus, typeLabel } from "./controls.js";
import { insertBookMention, insertLink, insertMention, mentionQuery } from "./mentions.js";
import { sortedByName, entitiesPath, useRequest } from "./requests.js";

const MarkdownPreview = lazy(() => import("./MarkdownPreview.js"));

/** Book kinds offered by the @ picker: what a DM links from prep notes. */
export const MENTION_BOOK_KINDS = "spell,creature,item,condition,rule";
type BookResult = Pick<BookRecord, "ref" | "name" | "kind" | "source">;
type Option =
  | { group: "entity"; key: string; entity: Entity }
  | { group: "book"; key: string; book: BookResult }
  | { group: "combat"; key: string; combat: Pick<Encounter, "id" | "name"> };

export function BodyEditor({ campaignId, body, onChange, label = t("world.body"), autoGrow = false, rows = 8 }: {
  campaignId: string; body: string; onChange: (body: string) => void; label?: string; autoGrow?: boolean; rows?: number;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const [linkAt, setLinkAt] = useState<{ start: number; end: number }>();
  const [tableAt, setTableAt] = useState<{ start: number; end: number }>();
  const [preview, setPreview] = useState(false);
  const [range, setRange] = useState<ReturnType<typeof mentionQuery>>(null);
  const [active, setActive] = useState(0);
  const params = new URLSearchParams({ q: range?.query ?? "", limit: "8" });
  const matches = useRequest<Page<Entity>>(range ? entitiesPath(campaignId) + "?" + params : null, 0, false, 120);
  const places = useRequest<Entity[]>(range ? entitiesPath(campaignId) + "?type=location" : null, 0, true);
  const query = range?.query.trim() ?? "";
  const books = useBookRequest<{ items: BookResult[] }>(range && query.length >= 2 ? ROUTES.book + "/search?" +
    new URLSearchParams({ q: query, kind: MENTION_BOOK_KINDS, limit: "6", group: "name" }) : null, 150);
  const combats = useRequest<Encounter[]>(range ? ROUTES.combats.replace(":campaignId", encodeURIComponent(campaignId)) : null, 0, true);
  const lower = query.toLocaleLowerCase();
  const options: Option[] = [
    ...sortedByName(matches?.data?.items ?? []).map(entity => ({ group: "entity" as const, key: entity.id, entity })),
    ...(books?.data?.items ?? []).map(book => ({ group: "book" as const, key: book.ref, book })),
    ...sortedByName((combats?.data ?? []).filter(row => !row.finished && row.deletedAt === null &&
      (!lower || row.name.toLocaleLowerCase().includes(lower)))).slice(0, 4)
      .map(combat => ({ group: "combat" as const, key: combat.id, combat })),
  ];

  function updateRange(textarea: HTMLTextAreaElement) {
    setRange(mentionQuery(textarea.value, textarea.selectionStart, textarea.selectionEnd));
    setActive(0);
  }

  function chooseOption(option: Option) {
    if (!range) return;
    const updated = option.group === "entity" ? insertMention(body, range, option.entity)
      : option.group === "book" ? insertBookMention(body, range, option.book)
      : insertLink(body, range, formatCombatLink(option.combat.name, option.combat.id));
    apply(updated);
  }

  function choose(entity: Pick<Entity, "id" | "name">, selection = range) {
    if (!selection) return;
    apply(insertMention(body, selection, entity));
  }

  function apply(updated: { body: string; caret: number }) {
    onChange(updated.body);
    setRange(null);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(updated.caret, updated.caret);
    });
  }

  const renderedPreview = preview && <Suspense fallback={<p role="status">{t("world.loading")}</p>}>
    <MarkdownPreview campaignId={campaignId} body={body} />
  </Suspense>;

  return <section className={autoGrow ? "world-panel world-body-grow" : "world-panel"}>
    <header className="world-heading">
      <h3><label htmlFor={preview ? undefined : id}>{label}</label></h3>
      {!preview && <IconButton icon="at-sign" label={t("world.linkEntity")} onClick={() => setLinkAt(linkAt ? undefined : {
        start: input.current?.selectionStart ?? body.length, end: input.current?.selectionEnd ?? body.length,
      })} />}
      {!preview && <IconButton icon="dice" label={t("tables.embed")} pressed={Boolean(tableAt)} onClick={() => setTableAt(tableAt ? undefined : {
        start: input.current?.selectionStart ?? body.length, end: input.current?.selectionEnd ?? body.length,
      })} />}
      <button type="button" onClick={() => { setRange(null); setPreview(!preview); }}>
        {t(preview ? "world.editMarkdown" : "world.preview")}
      </button>
    </header>
    {linkAt && !preview && <EntityPicker autoFocus campaignId={campaignId} label={t("world.linkEntity")}
      value={null} onChange={() => {}} onSelect={entity => { choose(entity, { ...linkAt, query: "" }); setLinkAt(undefined); }} />}
    {tableAt && !preview && <TableEmbedPicker campaignId={campaignId} onInsert={embed => {
      const before = body.slice(0, tableAt.start);
      const added = (before && !/\s$/.test(before) ? " " : "") + embed + " ";
      onChange(before + added + body.slice(tableAt.end));
      setTableAt(undefined);
      const caret = tableAt.start + added.length;
      requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(caret, caret); });
    }} />}
    {preview && !autoGrow
      ? renderedPreview
      : <div className="world-note-split">
        <div><textarea id={id} ref={input} rows={rows} value={body} placeholder={t("world.mentionHint")}
          className={preview ? "is-previewing" : undefined}
          style={autoGrow ? { minHeight: `calc(${rows}lh + var(--gap) + 2px)` } : undefined}
          aria-describedby={range ? id + "-results" : undefined}
          onChange={event => { onChange(event.target.value); updateRange(event.currentTarget); }}
          onClick={event => updateRange(event.currentTarget)}
          onBlur={event => {
            if (!(event.relatedTarget instanceof HTMLElement) || !document.getElementById(id + "-results")?.contains(event.relatedTarget)) setRange(null);
          }}
          onKeyDown={event => {
            if (!range) return;
            if (event.key === "Escape") { event.preventDefault(); setRange(null); return; }
            if (!options.length) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const direction = event.key === "ArrowDown" ? 1 : -1;
              setActive((active + direction + options.length) % options.length);
            }
            if (event.key === "Enter" && options[active]) {
              event.preventDefault();
              chooseOption(options[active]);
            }
          }}
          onKeyUp={event => {
            if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) updateRange(event.currentTarget);
          }} />
        {range && <div id={id + "-results"} className="world-picker-results"
          onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setRange(null); }}>
          <RequestStatus result={matches} empty={!options.length} />
          {(["entity", "book", "combat"] as const).map(group => {
            const rows = options.map((option, index) => ({ option, index })).filter(row => row.option.group === group);
            return rows.length ? <section key={group} className="world-picker-group" aria-label={t(`world.mentionGroup.${group}`)}>
              {group !== "entity" && <h4>{t(`world.mentionGroup.${group}`)}</h4>}
              <ul className="world-links">{rows.map(({ option, index }) => <li key={option.key}>
                <button type="button" className={index === active ? "world-highlight" : ""}
                  onMouseDown={event => event.preventDefault()} onClick={() => chooseOption(option)}>
                  {option.group === "entity" ? <>
                    <Icon name={entityIcon(option.entity.type)} /> {option.entity.name} <small>{typeLabel(option.entity.type)} {places?.data?.find(place => place.id === option.entity.parentId)?.name}</small>
                  </> : option.group === "book" ? <>
                    <Icon name="book" /> {option.book.name} <small>{t(`world.bookKind.${option.book.kind as "spell"}`)} · {option.book.source}</small>
                  </> : <>
                    <Icon name="combat" /> {option.combat.name} <small>{t("world.mentionGroup.combat")}</small>
                  </>}
                </button>
              </li>)}</ul>
            </section> : null;
          })}
        </div>}
        </div>
        {autoGrow
          ? preview && <div className="world-body-preview">{renderedPreview}</div>
          : <LivePreview campaignId={campaignId} body={body} />}
      </div>}
  </section>;
}


const wideEditor = "(min-width: 1400px)";

function subscribeToWidth(callback: () => void) {
  const media = window.matchMedia(wideEditor);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

function LivePreview({ campaignId, body }: { campaignId: string; body: string }) {
  const wide = useSyncExternalStore(subscribeToWidth, () => window.matchMedia(wideEditor).matches, () => false);
  return wide ? <div className="world-live-preview"><Suspense fallback={null}>
    <MarkdownPreview campaignId={campaignId} body={body} />
  </Suspense></div> : null;
}
