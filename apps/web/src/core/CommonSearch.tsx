import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ROUTES, type BookRecord, type Entity, type Page } from "@dmsp/shared";
import { entitiesPath, useRequest } from "../features/world/requests.js";
import { scopedLink, useCurrentCampaign, type ShellMode } from "./campaign-scope.js";
import { t } from "./i18n.js";

type BookHit = Pick<BookRecord, "ref" | "name" | "kind" | "source">;

export default function CommonSearch({ mode, onClose }: { mode: ShellMode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const scope = useCurrentCampaign();
  const [query, setQuery] = useState("");
  const q = query.trim();
  const entityParams = new URLSearchParams({ q, limit: "8" });
  const entityPath = q && scope.campaignId ? entitiesPath(scope.campaignId) + "?" + entityParams : null;
  const bookPath = q ? ROUTES.book + "/search?" + new URLSearchParams({ q, limit: "8" }) : null;
  const entities = useRequest<Page<Entity>>(entityPath, 0, false, 150);
  const books = useRequest<{ items: BookHit[] }>(bookPath, 0, false, 150);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    input.current?.focus();
    return () => { element.close(); };
  }, []);

  return <dialog ref={dialog} className="shell-search" aria-labelledby="shell-search-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    }}>
    <header>
      <h2 id="shell-search-title">{t("shell.search")}</h2>
      <button type="button" onClick={onClose}>{t("shell.searchClose")}</button>
    </header>
    <input ref={input} type="search" aria-label={t("shell.search")} placeholder={t("shell.searchHint")}
      autoComplete="off" maxLength={120} value={query} onChange={event => setQuery(event.target.value)} />
    {entityPath && scope.campaignId && <section>
      <h3>{t("world.entities")}</h3>
      <SearchStatus result={entities} />
      <ul>{entities?.data?.items.map(entity => <li key={entity.id}>
        <Link to={scopedLink("/" + mode + "/world/" + encodeURIComponent(entity.id), scope)}
          onClick={onClose}>{entity.name}<small>{t(`world.type.${entity.type}`)}</small></Link>
      </li>)}</ul>
    </section>}
    {bookPath && <section>
      <h3>{t("nav.reference")}</h3>
      <SearchStatus result={books} />
      <ul>{books?.data?.items.map(book => <li key={book.ref}>
        <Link to={scopedLink("/" + mode + "/reference", scope, { ref: book.ref })} onClick={onClose}>
          {book.name}<small>{t(`reference.kind.${book.kind}`)} · {book.source}</small>
        </Link>
      </li>)}</ul>
    </section>}
  </dialog>;
}

function SearchStatus({ result }: { result?: { data?: { items: unknown[] }; error?: string } }) {
  if (!result) return <p role="status">{t("world.loading")}</p>;
  if (result.error) return <p role="status">{t("shell.searchUnavailable")}</p>;
  if (!result.data?.items.length) return <p role="status">{t("reference.noResults")}</p>;
  return null;
}
