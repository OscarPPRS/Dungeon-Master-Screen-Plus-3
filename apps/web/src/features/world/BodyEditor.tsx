import { lazy, Suspense, useId, useRef, useState } from "react";
import type { Entity, Page } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { RequestStatus, typeLabel } from "./controls.js";
import { insertMention, mentionQuery } from "./mentions.js";
import { sortedByName, entitiesPath, useRequest } from "./requests.js";

const MarkdownPreview = lazy(() => import("./MarkdownPreview.js"));

export function BodyEditor({ campaignId, body, onChange }: { campaignId: string; body: string; onChange: (body: string) => void }) {
  const input = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const [preview, setPreview] = useState(false);
  const [range, setRange] = useState<ReturnType<typeof mentionQuery>>(null);
  const [active, setActive] = useState(0);
  const params = new URLSearchParams({ q: range?.query ?? "", limit: "12" });
  const matches = useRequest<Page<Entity>>(range ? entitiesPath(campaignId) + "?" + params : null, 0, false, 120);
  const options = sortedByName(matches?.data?.items ?? []);

  function updateRange(textarea: HTMLTextAreaElement) {
    setRange(mentionQuery(textarea.value, textarea.selectionStart, textarea.selectionEnd));
    setActive(0);
  }

  function choose(entity: Entity) {
    if (!range) return;
    const updated = insertMention(body, range, entity);
    onChange(updated.body);
    setRange(null);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(updated.caret, updated.caret);
    });
  }

  return <section className="world-panel">
    <header className="world-heading">
      <h3><label htmlFor={preview ? undefined : id}>{t("world.body")}</label></h3>
      <button type="button" onClick={() => { setRange(null); setPreview(!preview); }}>
        {t(preview ? "world.editMarkdown" : "world.preview")}
      </button>
    </header>
    {preview
      ? <Suspense fallback={<p role="status">{t("world.loading")}</p>}>
        <MarkdownPreview campaignId={campaignId} body={body} />
      </Suspense>
      : <>
        <textarea id={id} ref={input} rows={8} value={body} placeholder={t("world.mentionHint")}
          aria-describedby={range ? id + "-results" : undefined}
          onChange={event => { onChange(event.target.value); updateRange(event.currentTarget); }}
          onClick={event => updateRange(event.currentTarget)}
          onBlur={event => {
            if (!(event.relatedTarget instanceof HTMLElement) || !document.getElementById(id + "-results")?.contains(event.relatedTarget)) setRange(null);
          }}
          onKeyDown={event => {
            if (!range) return;
            if (event.key === "Escape") { setRange(null); return; }
            if (!options.length) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const direction = event.key === "ArrowDown" ? 1 : -1;
              setActive((active + direction + options.length) % options.length);
            }
            if (event.key === "Enter" && options[active]) {
              event.preventDefault();
              choose(options[active]);
            }
          }}
          onKeyUp={event => {
            if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) updateRange(event.currentTarget);
          }} />
        {range && <div id={id + "-results"} className="world-picker-results"
          onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setRange(null); }}>
          <RequestStatus result={matches} empty={!options.length} />
          <ul className="world-links">{options.map((entity, index) => <li key={entity.id}>
            <button type="button" className={index === active ? "world-highlight" : ""}
              onMouseDown={event => event.preventDefault()} onClick={() => choose(entity)}>
              {entity.name} <small>{typeLabel(entity.type)}</small>
            </button>
          </li>)}</ul>
        </div>}
      </>}
  </section>;
}
