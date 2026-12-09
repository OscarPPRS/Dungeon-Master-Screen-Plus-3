import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { ROUTES, type BookRecord, type Entity, type Page } from "@dmsp/shared";
import { entitiesPath, useRequest } from "../features/world/requests.js";
import { scopedLink, useCurrentCampaign, type ShellMode } from "./campaign-scope.js";
import { t } from "./i18n.js";
import { Chip, Icon, IconButton, Skeleton } from "./ui/index.js";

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

  return <dialog ref={dialog} className="shell-search anim-dialog" aria-labelledby="shell-search-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    }}>
    <header>
      <h2 id="shell-search-title"><Icon name="search" />{t("shell.search")}</h2>
      <IconButton icon="close" label={t("shell.searchClose")} onClick={onClose} />
    </header>
    <div className="shell-search-field">
      <Icon name="search" />
      <input ref={input} type="search" aria-label={t("shell.search")} placeholder={t("shell.searchHint")}
        autoComplete="off" maxLength={120} value={query} onChange={event => setQuery(event.target.value)} />
    </div>
    <div className="shell-search-results">
      {entityPath && scope.campaignId && <section>
        <h3><Icon name="world" />{t("world.entities")}</h3>
        <SearchStatus result={entities} />
        <ul className="anim-list">{entities?.data?.items.map((entity, index) => <li key={entity.id} style={{ "--i": index } as CSSProperties}>
          <Link to={scopedLink("/" + mode + "/world/" + encodeURIComponent(entity.id), scope)}
            onClick={onClose}><span>{entity.name}</span><Chip entity={entity.type}>{t(`world.type.${entity.type}`)}</Chip></Link>
        </li>)}</ul>
      </section>}
      {bookPath && <section>
        <h3><Icon name="reference" />{t("nav.reference")}</h3>
        <SearchStatus result={books} />
        <ul className="anim-list">{books?.data?.items.map((book, index) => <li key={book.ref} style={{ "--i": index } as CSSProperties}>
          <Link to={scopedLink("/" + mode + "/reference", scope, { ref: book.ref })} onClick={onClose}>
            <span><Icon name="book" />{book.name}</span><small>{t(`reference.kind.${book.kind}`)} · {book.source}</small>
          </Link>
        </li>)}</ul>
      </section>}
    </div>
  </dialog>;
}

function SearchStatus({ result }: { result?: { data?: { items: unknown[] }; error?: string } }) {
  if (!result) return <div role="status" className="shell-search-status">
    <span className="sr-only">{t("world.loading")}</span><Skeleton lines={2} />
  </div>;
  if (result.error) return <p role="status" className="shell-search-status">{t("shell.searchUnavailable")}</p>;
  if (!result.data?.items.length) return <p role="status" className="shell-search-status">{t("reference.noResults")}</p>;
  return null;
}
