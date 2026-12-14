import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link, useNavigate, type To } from "react-router-dom";
import { ROUTES, type BookRecord, type Entity, type Page } from "@dmsp/shared";
import { useDice } from "../features/reference/dice/index.js";
import { entitiesPath, useRequest, worldUrl } from "../features/world/requests.js";
import { scopedLink, useCurrentCampaign, type ShellMode } from "./campaign-scope.js";
import { t } from "./i18n.js";
import { Chip, Icon, IconButton, Skeleton, cycleTheme, type IconName } from "./ui/index.js";

type BookHit = Pick<BookRecord, "ref" | "name" | "kind" | "source">;
type SessionHit = { id: string; name: string; status?: string };
type CombatHit = { id: string; name: string; round: number; finished?: boolean };
type TableHit = { id: string; name: string };

type PaletteItem = {
  id: string;
  to?: To;
  run?: () => void;
};

function matchesQuery(text: string, q: string) {
  return !q || text.toLowerCase().includes(q.toLowerCase());
}

export default function CommonSearch({
  mode,
  onClose,
  onOpenShortcuts,
}: {
  mode: ShellMode;
  onClose: () => void;
  onOpenShortcuts?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Map<string, HTMLElement>>(new Map());
  const navigate = useNavigate();
  const scope = useCurrentCampaign();
  const { setOpen: setDiceOpen } = useDice();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const q = query.trim();
  const table = mode === "table";

  const entityParams = new URLSearchParams({ q, limit: "8" });
  const entityPath = q && scope.campaignId ? entitiesPath(scope.campaignId) + "?" + entityParams : null;
  const bookPath = q ? ROUTES.book + "/search?" + new URLSearchParams({ q, limit: "8" }) : null;
  const sessionPath = scope.campaignId ? ROUTES.sessions.replace(":campaignId", encodeURIComponent(scope.campaignId)) + "?limit=50" : null;
  const combatPath = scope.campaignId ? ROUTES.combats.replace(":campaignId", encodeURIComponent(scope.campaignId)) + "?limit=50" : null;
  const campaignTablesPath = scope.campaignId ? "/campaigns/" + encodeURIComponent(scope.campaignId) + ROUTES.tables + "?limit=50" : null;

  const entities = useRequest<Page<Entity>>(entityPath, 0, false, 150);
  const books = useRequest<{ items: BookHit[] }>(bookPath, 0, false, 150);
  const sessionsReq = useRequest<Page<SessionHit>>(sessionPath);
  const combatsReq = useRequest<Page<CombatHit>>(combatPath);
  const campaignTablesReq = useRequest<Page<TableHit>>(campaignTablesPath);
  const globalTablesReq = useRequest<Page<TableHit>>(ROUTES.tables + "?limit=50");

  const quickActions = useMemo(() => {
    const list: Array<{ id: string; label: string; hint?: string; icon: IconName; to?: To; run?: () => void }> = [];
    if (scope.campaignId) {
      list.push({
        id: "action:new-npc",
        label: t("home.addNpcLabel"),
        hint: t("nav.world"),
        icon: "plus",
        to: worldUrl(scope.campaignId, undefined, table) + "&new=npc",
      });
      list.push({
        id: "action:new-location",
        label: t("home.addPlaceLabel"),
        hint: t("nav.world"),
        icon: "plus",
        to: worldUrl(scope.campaignId, undefined, table) + "&new=location",
      });
    }
    list.push({
      id: "action:combat",
      label: t("palette.openCombat"),
      hint: "g c",
      icon: "combat",
      to: scopedLink("/" + mode + "/combat", scope),
    });
    list.push({
      id: "action:tree",
      label: t("palette.openTree"),
      hint: "g t",
      icon: "outline",
      to: scopedLink("/" + mode + "/tree", scope),
    });
    list.push({
      id: "action:dice",
      label: t("palette.rollDice"),
      hint: "d",
      icon: "dice",
      run: () => { setDiceOpen(true); onClose(); },
    });
    list.push({
      id: "action:theme",
      label: t("palette.cycleTheme"),
      icon: "palette",
      run: () => { cycleTheme(); onClose(); },
    });
    if (onOpenShortcuts) {
      list.push({
        id: "action:shortcuts",
        label: t("shortcuts.title"),
        hint: "?",
        icon: "keyboard",
        run: onOpenShortcuts,
      });
    }
    return list.filter(action => matchesQuery(action.label + " " + (action.hint ?? ""), q));
  }, [mode, onClose, onOpenShortcuts, q, scope, setDiceOpen, table]);

  const entityHits = useMemo(() => (q && scope.campaignId ? entities?.data?.items ?? [] : []), [entities?.data?.items, q, scope.campaignId]);
  const sessionHits = useMemo(
    () => (q ? (sessionsReq?.data?.items ?? []).filter(item => matchesQuery(item.name, q)).slice(0, 6) : []),
    [q, sessionsReq?.data?.items],
  );
  const combatHits = useMemo(
    () => (q ? (combatsReq?.data?.items ?? []).filter(item => matchesQuery(item.name, q)).slice(0, 6) : []),
    [combatsReq?.data?.items, q],
  );
  const tableHits = useMemo(() => {
    if (!q) return [];
    const seen = new Set<string>();
    const combined: TableHit[] = [];
    for (const item of [...(campaignTablesReq?.data?.items ?? []), ...(globalTablesReq?.data?.items ?? [])]) {
      if (seen.has(item.id) || !matchesQuery(item.name, q)) continue;
      seen.add(item.id);
      combined.push(item);
      if (combined.length >= 6) break;
    }
    return combined;
  }, [campaignTablesReq?.data?.items, globalTablesReq?.data?.items, q]);
  const bookHits = useMemo(() => (q ? books?.data?.items ?? [] : []), [books?.data?.items, q]);

  const flatItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];
    for (const action of quickActions) items.push({ id: action.id, to: action.to, run: action.run });
    for (const entity of entityHits) {
      items.push({ id: "entity:" + entity.id, to: scopedLink("/" + mode + "/world/" + encodeURIComponent(entity.id), scope) });
    }
    for (const session of sessionHits) {
      items.push({
        id: "session:" + session.id,
        to: scopedLink(table ? "/table/notes" : "/manage/sessions", { campaignId: scope.campaignId, sessionId: session.id }),
      });
    }
    for (const combat of combatHits) {
      items.push({ id: "combat:" + combat.id, to: scopedLink("/" + mode + "/combat", scope, { encounter: combat.id }) });
    }
    for (const tbl of tableHits) {
      items.push({
        id: "table:" + tbl.id,
        to: scopedLink(table ? "/table/generators/tables" : "/manage/generators", scope),
      });
    }
    for (const book of bookHits) {
      items.push({ id: "book:" + book.ref, to: scopedLink("/" + mode + "/reference", scope, { ref: book.ref }) });
    }
    return items;
  }, [bookHits, combatHits, entityHits, mode, quickActions, scope, sessionHits, table, tableHits]);

  const safeIndex = flatItems.length ? Math.min(activeIndex, flatItems.length - 1) : -1;
  const activeId = safeIndex >= 0 ? flatItems[safeIndex]!.id : undefined;

  useEffect(() => {
    setActiveIndex(0);
  }, [q]);

  useEffect(() => {
    if (!activeId) return;
    itemRefs.current.get(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    input.current?.focus();
    return () => { element.close(); };
  }, []);

  function activate(item: PaletteItem) {
    if (item.run) {
      item.run();
      return;
    }
    if (item.to) {
      navigate(item.to);
      onClose();
    }
  }

  function bindRef(id: string) {
    return (node: HTMLElement | null) => {
      if (node) itemRefs.current.set(id, node);
      else itemRefs.current.delete(id);
    };
  }

  const indexOf = (id: string) => flatItems.findIndex(item => item.id === id);

  return <dialog ref={dialog} className="shell-search anim-dialog" aria-labelledby="shell-search-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === dialog.current) onClose(); }}
    onKeyDown={event => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowDown" && flatItems.length > 0) {
        event.preventDefault();
        setActiveIndex(current => (current + 1) % flatItems.length);
      } else if (event.key === "ArrowUp" && flatItems.length > 0) {
        event.preventDefault();
        setActiveIndex(current => (current - 1 + flatItems.length) % flatItems.length);
      } else if (event.key === "Enter" && safeIndex >= 0) {
        event.preventDefault();
        activate(flatItems[safeIndex]!);
      }
    }}>
    <header>
      <h2 id="shell-search-title"><Icon name="search" />{t("palette.title")}</h2>
      <IconButton icon="close" label={t("shell.searchClose")} onClick={onClose} />
    </header>
    <div className="shell-search-field">
      <Icon name="search" />
      <input ref={input} type="search" role="combobox" aria-expanded="true" aria-controls="shell-search-results"
        aria-activedescendant={activeId ? "palette-opt-" + activeId : undefined}
        aria-label={t("shell.search")} placeholder={t("palette.hint")}
        autoComplete="off" maxLength={120} value={query} onChange={event => setQuery(event.target.value)} />
    </div>
    <div id="shell-search-results" className="shell-search-results" role="listbox">
      {quickActions.length > 0 && <section>
        <h3><Icon name="zap" />{t("palette.actions")}</h3>
        <ul className="anim-list">{quickActions.map((action, index) => {
          const active = activeId === action.id;
          const idx = indexOf(action.id);
          return <li key={action.id} id={"palette-opt-" + action.id} role="option" aria-selected={active}
            style={{ "--i": index } as CSSProperties}>
            {action.to
              ? <Link ref={bindRef(action.id)} to={action.to} data-active={active || undefined}
                onMouseEnter={() => { if (idx >= 0) setActiveIndex(idx); }} onClick={onClose}>
                <span><Icon name={action.icon} />{action.label}</span>
                {action.hint && <small>{action.hint}</small>}
              </Link>
              : <button ref={bindRef(action.id)} type="button" data-active={active || undefined}
                onMouseEnter={() => { if (idx >= 0) setActiveIndex(idx); }} onClick={() => action.run?.()}>
                <span><Icon name={action.icon} />{action.label}</span>
                {action.hint && <small>{action.hint}</small>}
              </button>}
          </li>;
        })}</ul>
      </section>}

      {entityPath && scope.campaignId && <section>
        <h3><Icon name="world" />{t("world.entities")}</h3>
        <SearchStatus result={entities} />
        <ul className="anim-list">{entityHits.map((entity, index) => {
          const id = "entity:" + entity.id;
          const active = activeId === id;
          const idx = indexOf(id);
          return <li key={entity.id} id={"palette-opt-" + id} role="option" aria-selected={active}
            style={{ "--i": index } as CSSProperties}>
            <Link ref={bindRef(id)} data-active={active || undefined}
              to={scopedLink("/" + mode + "/world/" + encodeURIComponent(entity.id), scope)}
              onMouseEnter={() => { if (idx >= 0) setActiveIndex(idx); }} onClick={onClose}>
              <span>{entity.name}</span><Chip entity={entity.type}>{t(`world.type.${entity.type}`)}</Chip>
            </Link>
          </li>;
        })}</ul>
      </section>}

      {sessionHits.length > 0 && <section>
        <h3><Icon name="sessions" />{t("nav.sessions")}</h3>
        <ul className="anim-list">{sessionHits.map((session, index) => {
          const id = "session:" + session.id;
          const active = activeId === id;
          const idx = indexOf(id);
          return <li key={session.id} id={"palette-opt-" + id} role="option" aria-selected={active}
            style={{ "--i": index } as CSSProperties}>
            <Link ref={bindRef(id)} data-active={active || undefined}
              to={scopedLink(table ? "/table/notes" : "/manage/sessions", { campaignId: scope.campaignId, sessionId: session.id })}
              onMouseEnter={() => { if (idx >= 0) setActiveIndex(idx); }} onClick={onClose}>
              <span><Icon name="sessions" />{session.name}</span>
              {session.status && <small>{session.status}</small>}
            </Link>
          </li>;
        })}</ul>
      </section>}

      {combatHits.length > 0 && <section>
        <h3><Icon name="combat" />{t("nav.combat")}</h3>
        <ul className="anim-list">{combatHits.map((combat, index) => {
          const id = "combat:" + combat.id;
          const active = activeId === id;
          const idx = indexOf(id);
          return <li key={combat.id} id={"palette-opt-" + id} role="option" aria-selected={active}
            style={{ "--i": index } as CSSProperties}>
            <Link ref={bindRef(id)} data-active={active || undefined}
              to={scopedLink("/" + mode + "/combat", scope, { encounter: combat.id })}
              onMouseEnter={() => { if (idx >= 0) setActiveIndex(idx); }} onClick={onClose}>
              <span><Icon name="combat" />{combat.name}</span>
              <small>{combat.finished ? t("combat.finished") : combat.round > 0 ? `${t("combat.round")} ${combat.round}` : t("combat.preparation")}</small>
            </Link>
          </li>;
        })}</ul>
      </section>}

      {tableHits.length > 0 && <section>
        <h3><Icon name="dice" />{t("tables.title")}</h3>
        <ul className="anim-list">{tableHits.map((tbl, index) => {
          const id = "table:" + tbl.id;
          const active = activeId === id;
          const idx = indexOf(id);
          return <li key={tbl.id} id={"palette-opt-" + id} role="option" aria-selected={active}
            style={{ "--i": index } as CSSProperties}>
            <Link ref={bindRef(id)} data-active={active || undefined}
              to={scopedLink(table ? "/table/generators/tables" : "/manage/generators", scope)}
              onMouseEnter={() => { if (idx >= 0) setActiveIndex(idx); }} onClick={onClose}>
              <span><Icon name="dice" />{tbl.name}</span>
              <small>{t("tables.title")}</small>
            </Link>
          </li>;
        })}</ul>
      </section>}

      {bookPath && <section>
        <h3><Icon name="reference" />{t("nav.reference")}</h3>
        <SearchStatus result={books} />
        <ul className="anim-list">{bookHits.map((book, index) => {
          const id = "book:" + book.ref;
          const active = activeId === id;
          const idx = indexOf(id);
          return <li key={book.ref} id={"palette-opt-" + id} role="option" aria-selected={active}
            style={{ "--i": index } as CSSProperties}>
            <Link ref={bindRef(id)} data-active={active || undefined}
              to={scopedLink("/" + mode + "/reference", scope, { ref: book.ref })}
              onMouseEnter={() => { if (idx >= 0) setActiveIndex(idx); }} onClick={onClose}>
              <span><Icon name="book" />{book.name}</span><small>{t(`reference.kind.${book.kind}`)} · {book.source}</small>
            </Link>
          </li>;
        })}</ul>
      </section>}
    </div>
    <footer className="shell-search-footer">
      <span><kbd>↑</kbd> <kbd>↓</kbd> {t("palette.navigate")}</span>
      <span><kbd>↵</kbd> {t("palette.activate")}</span>
      <span><kbd>Esc</kbd> {t("combat.close")}</span>
    </footer>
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
