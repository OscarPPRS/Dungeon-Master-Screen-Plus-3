/**
 * Campaign tree: every place and what belongs to it, as one indented outline. Drag (or "Move to…") rewrites the
 * real field of each entity — see model.ts for which one.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ENTITY_TYPES, type Entity, type EntityType } from "@dmsp/shared";
import { useCurrentCampaign } from "../../../core/campaign-scope.js";
import { t } from "../../../core/i18n.js";
import {
  Button, Chip, EmptyState, Icon, IconButton, PageHeader, Skeleton, entityIcon, readStored, useToast, writeStored,
} from "../../../core/ui/index.js";
import { Highlight, useEntities } from "../../sessions/journal-ui.js";
import { optionLabel, typeGroup, typeLabel } from "../controls.js";
import { EntitySheet } from "../EntitySheet.js";
import { entitiesPath, errorText, save } from "../requests.js";
import { useTreeDrag, type DropHover } from "./drag.js";
import {
  UNPLACED, WORLD, ancestorsOf, buildTree, canDrop, createMoveQueue, filterTree, fold, matchRange, movedFields,
  placementFields, treeTypeOrder, visibleRows, type CampaignTree, type MoveQueue, type PlacementFields, type TreeNode,
} from "./model.js";
import "../world.css";
import "./tree.css";

const zooms = [0.85, 1, 1.2] as const;

function TreePage({ table }: { table: boolean }) {
  const { campaignId } = useCurrentCampaign();
  return <section className={"world-feature tree-page" + (table ? " is-table" : "")}>
    <PageHeader title={t("tree.title")} />
    {campaignId ? <CampaignTreeView key={campaignId} campaignId={campaignId} table={table} />
      : <EmptyState icon="campaigns" title={t("campaigns.choose")} />}
  </section>;
}

export function ManageTree() { return <TreePage table={false} />; }
export function TableTree() { return <TreePage table />; }

function readSet(key: string): Set<string> | null {
  try {
    const value: unknown = JSON.parse(readStored(key) ?? "null");
    return Array.isArray(value) ? new Set(value.filter((item): item is string => typeof item === "string")) : null;
  } catch {
    return null;
  }
}

const nodeName = (node: TreeNode) => node.entity?.name ?? t(node.id === WORLD ? "nav.world" : "tree.unplaced");

function CampaignTreeView({ campaignId, table }: { campaignId: string; table: boolean }) {
  const path = entitiesPath(campaignId);
  const result = useEntities(campaignId, path);
  const toast = useToast();
  // Optimistic copies over the downloaded list, reconciled against server updates via `moveQueue`.
  const [overrides, setOverrides] = useState<ReadonlyMap<string, Entity>>(new Map());
  const offline = Boolean(result.offline);
  const canMove = !offline;
  const offlineRef = useRef(offline);
  offlineRef.current = offline;
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const pathRef = useRef(path);
  pathRef.current = path;
  const moveQueueRef = useRef<MoveQueue | null>(null);
  if (!moveQueueRef.current) {
    moveQueueRef.current = createMoveQueue({
      save: entity => save<Entity>(pathRef.current + "/" + encodeURIComponent(entity.id), entity, true),
      onOverridesChange: setOverrides,
      onError: error => toastRef.current.error(errorText(error)),
      isOffline: () => offlineRef.current,
    });
  }
  const moveQueue = moveQueueRef.current;

  useEffect(() => {
    moveQueue.reset();
    return () => { moveQueue.reset(true); };
  }, [moveQueue, campaignId]);
  useEffect(() => {
    if (result.data) moveQueue.reconcile(result.data);
  }, [moveQueue, result.data]);

  const entities = useMemo(() => (result.data ?? []).map(entity => overrides.get(entity.id) ?? entity), [result.data, overrides]);
  const entitiesRef = useRef(entities);
  entitiesRef.current = entities;
  const tree = useMemo(() => buildTree(entities), [entities]);

  const expandedKey = "dmsp.tree.expanded." + campaignId;
  const [stored, setExpandedState] = useState(() => readSet(expandedKey));
  // First visit: the world and its top-level places are open.
  const expanded = useMemo(() => stored ?? new Set([WORLD, ...tree.root.children.map(node => node.id)]), [stored, tree]);
  const [searchExpanded, setSearchExpanded] = useState<{ query: string; ids: Set<string> }>();
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const typeList = params.get("types") ?? "";
  const types = useMemo<ReadonlySet<EntityType>>(
    () => new Set(ENTITY_TYPES.filter(type => typeList.split(",").includes(type))), [typeList]);
  const setParam = (name: string, value: string) => setParams(previous => {
    const next = new URLSearchParams(previous);
    if (value) next.set(name, value);
    else next.delete(name);
    return next;
  }, { replace: true });
  const zoomKey = `dmsp.tree.zoom.${table ? "table" : "manage"}`;
  const [zoom, setZoom] = useState(() => Math.min(2, Math.max(0, Number(readStored(zoomKey) ?? 1) || 0)));
  const [focusId, setFocusId] = useState<string>(WORLD);
  const [open, setOpen] = useState<string>();
  /** Entries whose new place is being chosen. */
  const [moving, setMoving] = useState<string[]>();
  /** Defined while selecting several entries. */
  const [picked, setPicked] = useState<ReadonlySet<string>>();
  const [tag, setTag] = useState("");
  useEffect(() => {
    if (canMove) return;
    setMoving(undefined);
    setPicked(undefined);
  }, [canMove]);
  const chosen = entities.filter(entity => picked?.has(entity.id) && tree.nodes.has(entity.id));
  const container = useRef<HTMLDivElement | null>(null);

  const setExpanded = (next: Set<string>) => {
    setExpandedState(next);
    writeStored(expandedKey, JSON.stringify([...next]));
  };
  const filter = useMemo(() => filterTree(tree, { query, types }), [tree, query, types]);
  // While filtering, open state is temporary: the stored one plus the branches that hold matches.
  const searching = filter.visible !== undefined;
  const filterKey = query.trim() + "|" + [...types].sort().join();
  const effective = useMemo(() => {
    if (!searching) return expanded;
    if (searchExpanded?.query === filterKey) return searchExpanded.ids;
    return new Set([...expanded, ...filter.reveal]);
  }, [searching, expanded, searchExpanded, filterKey, filter]);
  const rows = useMemo(() => visibleRows(tree, effective, { ...filter, reveal: new Set() }), [tree, effective, filter]);
  const folded = fold(query.trim());

  function setOpenIds(ids: Set<string>) {
    if (searching) setSearchExpanded({ query: filterKey, ids });
    else setExpanded(ids);
  }
  function toggle(id: string, value?: boolean) {
    const next = new Set(effective);
    if (value ?? !next.has(id)) next.add(id);
    else next.delete(id);
    setOpenIds(next);
  }
  function expandAll() {
    setOpenIds(new Set([...tree.nodes.values()].filter(node => node.children.length).map(node => node.id)));
  }

  // Keep keyboard focus on an existing row.
  const focusRow = rows.find(row => row.node.id === focusId) ? focusId : rows[0]?.node.id;
  const lastFocus = useRef<string>();
  useEffect(() => {
    if (!focusRow || lastFocus.current === focusRow) return;
    lastFocus.current = focusRow;
    if (container.current?.contains(document.activeElement)) {
      container.current.querySelector<HTMLElement>(`[data-tree-id="${focusRow}"]`)?.focus();
    }
  }, [focusRow]);

  function apply(entity: Entity, fields: PlacementFields, announce?: { place: string; undo: PlacementFields }) {
    if (!moveQueue.enqueue(entity, fields)) return;
    if (announce) {
      toast.success(t("world.moved").replace("{entry}", entity.name).replace("{place}", announce.place), {
        action: { label: t("world.undoMove"), onClick: () => {
          if (offlineRef.current) return;
          const current = entitiesRef.current.find(candidate => candidate.id === entity.id) ?? entity;
          apply(current, announce.undo);
        } },
      });
    }
  }

  function move(entity: Entity, target: string) {
    if (!canMove) return;
    const check = canDrop(tree, entity, target);
    if (!check.ok) {
      if (check.reason === "self") toast.error(t("world.moveIntoSelf"));
      return;
    }
    const place = tree.nodes.get(target)!;
    apply(entity, movedFields(tree, entity, target), { place: nodeName(place), undo: placementFields(entity) });
    // Keep the moved entry in view under its new place.
    const next = new Set(effective);
    for (const id of [target, ...ancestorsOf(tree, target)]) next.add(id);
    setOpenIds(next);
    setFocusId(entity.id);
  }

  /** Several entries at once, with a single undo. */
  function applyAll(changes: { entity: Entity; fields: PlacementFields; undo: PlacementFields }[], message: string) {
    const sent = changes.filter(({ entity, fields }) => moveQueue.enqueue(entity, fields));
    setPicked(undefined);
    if (!sent.length) return;
    toast.success(message, { action: { label: t("world.undoMove"), onClick: () => {
      for (const { entity, undo } of sent) {
        moveQueue.enqueue(entitiesRef.current.find(candidate => candidate.id === entity.id) ?? entity, undo);
      }
    } } });
  }

  function moveAll(group: Entity[], target: string) {
    applyAll(group.filter(entity => canDrop(tree, entity, target).ok)
      .map(entity => ({ entity, fields: movedFields(tree, entity, target), undo: placementFields(entity) })),
    t("tree.movedMany").replace("{count}", String(group.length)).replace("{place}", nodeName(tree.nodes.get(target)!)));
    const next = new Set(effective);
    for (const id of [target, ...ancestorsOf(tree, target)]) next.add(id);
    setOpenIds(next);
  }

  function tagAll() {
    const value = tag.trim();
    if (!value || !chosen.length) return;
    applyAll(chosen.filter(entity => !entity.tags.includes(value)).map(entity => ({
      entity, fields: { ...placementFields(entity), tags: [...entity.tags, value] },
      undo: { ...placementFields(entity), tags: entity.tags },
    })), t("tree.tagged").replace("{tag}", value));
    setTag("");
  }

  function resolve(dragged: string, row: string): DropHover {
    if (!canMove) return { target: null, ok: false };
    const entity = tree.nodes.get(dragged)?.entity;
    if (!entity) return { target: null, ok: false };
    const direct = canDrop(tree, entity, row);
    if (direct.ok || direct.reason !== "type") return { target: row, ok: direct.ok, same: !direct.ok && direct.reason === "same" };
    // Dropping on an entry that can't hold it means "next to it": use the entry's own place.
    const parent = tree.parents.get(row);
    const rowEntity = tree.nodes.get(row)?.entity;
    if (parent && rowEntity && rowEntity.type !== "location") {
      const sibling = canDrop(tree, entity, parent);
      if (sibling.ok || (!sibling.ok && sibling.reason === "same")) return { target: parent, ok: sibling.ok, same: !sibling.ok };
    }
    return { target: row, ok: false };
  }

  const drag = useTreeDrag({
    container, resolve,
    onDrop: (dragged, target) => {
      const entity = tree.nodes.get(dragged)?.entity;
      if (entity) move(entity, target);
    },
    onLinger: row => {
      const node = tree.nodes.get(row);
      if (node?.children.length && !effective.has(row)) toggle(row, true);
    },
    label: id => tree.nodes.get(id)?.entity?.name ?? "",
  });
  const attachDrag = drag.attach;
  const treeRef = useCallback((element: HTMLDivElement | null) => {
    container.current = element;
    attachDrag(element);
  }, [attachDrag]);
  const dragged = drag.dragging ? tree.nodes.get(drag.dragging)?.entity : undefined;

  function activate(node: TreeNode) {
    if (picked && node.entity) {
      const next = new Set(picked);
      if (!next.delete(node.id)) next.add(node.id);
      setPicked(next);
      return;
    }
    if (node.entity) setOpen(node.id);
    else toggle(node.id);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLElement && event.target.closest("button, input, a")) return;
    const index = rows.findIndex(row => row.node.id === focusRow);
    const row = rows[index];
    if (!row) return;
    const go = (target: number) => {
      const next = rows[Math.max(0, Math.min(rows.length - 1, target))];
      if (next) {
        setFocusId(next.node.id);
        container.current?.querySelector<HTMLElement>(`[data-tree-id="${next.node.id}"]`)?.focus();
      }
    };
    const handled = () => event.preventDefault();
    switch (event.key) {
      case "ArrowDown": handled(); go(index + 1); break;
      case "ArrowUp": handled(); go(index - 1); break;
      case "Home": handled(); go(0); break;
      case "End": handled(); go(rows.length - 1); break;
      case "ArrowRight":
        handled();
        if (row.branch && !row.expanded) toggle(row.node.id, true);
        else if (row.expanded) go(index + 1);
        break;
      case "ArrowLeft": {
        handled();
        if (row.expanded) toggle(row.node.id, false);
        else {
          const parent = tree.parents.get(row.node.id);
          const at = rows.findIndex(candidate => candidate.node.id === parent);
          if (at >= 0) go(at);
        }
        break;
      }
      case "Enter": case " ": handled(); activate(row.node); break;
      case "m": case "M":
        if (canMove && row.node.entity) { handled(); setMoving([row.node.id]); }
        break;
    }
  }

  if (result.error) return <p role="alert">{result.error}</p>;
  if (!result.data) return <Skeleton />;

  const present = new Set(entities.filter(entity => entity.deletedAt === null).map(entity => entity.type));
  const chooseType = (type: EntityType) => {
    const next = new Set(types);
    if (next.has(type)) next.delete(type);
    else next.add(type);
    setParam("types", [...next].join(","));
  };
  const changeZoom = (delta: number) => {
    const next = Math.min(2, Math.max(0, zoom + delta));
    setZoom(next);
    writeStored(zoomKey, String(next));
  };
  const movingEntities = (moving ?? []).flatMap(id => tree.nodes.get(id)?.entity ?? []);
  const hoverName = drag.hover.target ? tree.nodes.get(drag.hover.target) : undefined;

  return <div className="tree-layout">
    <div className="tree-toolbar" data-tree-sticky="">
      <label className="world-picker-input tree-search">
        <Icon name="search" />
        <input type="search" value={query} placeholder={t("tree.search")} aria-label={t("tree.search")}
          onChange={event => setParam("q", event.target.value)} />
      </label>
      <div className="tree-actions">
        <IconButton icon="chevron-down" label={t("tree.expandAll")} onClick={expandAll} />
        <IconButton icon="chevron-up" label={t("tree.collapseAll")} onClick={() => setOpenIds(new Set())} />
        <span className="ui-segmented" role="group">
          <IconButton icon="minus" label={t("tree.zoomOut")} disabled={zoom === 0} onClick={() => changeZoom(-1)} />
          <IconButton icon="plus" label={t("tree.zoomIn")} disabled={zoom === 2} onClick={() => changeZoom(1)} />
        </span>
        {canMove && <Button onClick={() => setPicked(picked ? undefined : new Set())}>
          {t(picked ? "world.cancel" : "tree.select")}</Button>}
      </div>
      <div className="world-type-strip tree-types" role="group" aria-label={t("tree.types")}>
        <Chip selected={types.size === 0} onClick={() => setParam("types", "")}>{t("world.all")}</Chip>
        {treeTypeOrder.filter(type => present.has(type)).map(type => <Chip key={type} entity={type}
          selected={types.has(type)} onClick={() => chooseType(type)}>
          {typeGroup(type)}
        </Chip>)}
      </div>
      <p className="tree-status" role="status">
        {dragged ? drag.hover.target ? drag.hover.ok
          ? t("tree.dropInto").replace("{place}", hoverName ? nodeName(hoverName) : "")
          : t(drag.hover.same ? "tree.alreadyHere" : "tree.cannotDrop") : dragged.name
          : filter.visible ? <span className="sr-only">{t("tree.matches").replace("{count}", String(filter.matches.size))}</span> : ""}
      </p>
    </div>
    {filter.visible && filter.matches.size === 0 && <EmptyState icon="search" title={t("tree.noMatches")} />}
    <div ref={treeRef} hidden={filter.visible && filter.matches.size === 0} role="tree" aria-label={t("tree.title")} aria-describedby="tree-keys"
      aria-multiselectable={picked ? true : undefined}
      className={"tree" + (dragged ? " is-dragging" : "")} style={{ "--tree-zoom": zooms[zoom] } as CSSProperties}
      onKeyDown={onKeyDown}>
      {rows.map(row => {
        const { node } = row;
        const entity = node.entity;
        const id = node.id;
        const match = filter.matches.has(id);
        const range = match && folded && entity ? matchRange(entity.name, folded) : null;
        const droppable = dragged ? canDrop(tree, dragged, id).ok : false;
        const hovered = drag.hover.target === id;
        const classes = ["tree-row", entity ? "is-" + entity.type : "is-group",
          match && "is-match", filter.visible && !match && entity && "is-context",
          dragged && droppable && "can-drop", hovered && (drag.hover.ok ? "is-drop-ok" : drag.hover.same ? "is-drop-same" : "is-drop-bad"),
          drag.dragging === id && "is-dragged"].filter(Boolean).join(" ");
        const label: ReactNode = range ? <Highlight text={entity!.name} ranges={[range]} /> : nodeName(node);
        const kind = entity ? entity.type === "location" ? optionLabel(entity.data.kind) : typeLabel(entity.type) : "";
        return <div key={id} role="treeitem" data-tree-id={id} className={classes}
          aria-label={[nodeName(node), kind].filter(Boolean).join(", ")}
          aria-level={row.depth + 1} aria-setsize={row.size} aria-posinset={row.position}
          aria-expanded={row.branch ? row.expanded : undefined} aria-selected={picked ? picked.has(id) : id === open}
          tabIndex={id === focusRow ? 0 : -1} style={{ "--depth": row.depth } as CSSProperties}
          onFocus={() => setFocusId(id)}
          onPointerDown={canMove && entity && !picked ? event => drag.onPointerDown(event, id) : undefined}
          onClick={event => {
            if (drag.consumeClick() || (event.target as HTMLElement).closest("button, a")) return;
            setFocusId(id);
            activate(node);
          }}>
          <span className="tree-indent" aria-hidden="true" />
          {row.branch ? <button type="button" className="tree-toggle" tabIndex={-1} aria-hidden="true"
            onClick={() => { setFocusId(id); toggle(id); }}><Icon name="chevron-right" /></button>
            : <span className="tree-toggle" aria-hidden="true" />}
          <span className="tree-type" aria-hidden="true">
            <Icon name={entity ? picked?.has(id) ? "check" : entityIcon(entity.type) : id === WORLD ? "world" : "pin"} />
          </span>
          <span className="tree-name">{label}</span>
          <small className="tree-kind">{kind}</small>
          {!table && !picked && entity?.type === "location" && <Link className="ui-icon-button tree-add" tabIndex={-1}
            aria-label={t("tree.addIn").replace("{place}", entity.name)} title={t("tree.addIn").replace("{place}", entity.name)}
            to={"/manage/world?" + new URLSearchParams({ campaign: campaignId, new: "npc", parent: id })}><Icon name="plus" /></Link>}
          {entity && !picked && <IconButton icon="move" className="tree-move" tabIndex={-1}
            disabled={!canMove} title={offline ? t("journal.offline") : undefined}
            label={t("world.moveToTitle").replace("{name}", entity.name)} onClick={() => { if (canMove) setMoving([id]); }} />}
        </div>;
      })}
    </div>
    {picked && <form className="tree-selection" aria-label={t("tree.select")} onSubmit={event => { event.preventDefault(); tagAll(); }}>
      <strong role="status">{t("tree.selected").replace("{count}", String(chosen.length))}</strong>
      <Button icon="move" variant="primary" disabled={!chosen.length} onClick={() => setMoving(chosen.map(entity => entity.id))}>{t("world.moveTo")}</Button>
      <input value={tag} maxLength={80} aria-label={t("tree.tag")} placeholder={t("tree.tag")} onChange={event => setTag(event.target.value)} />
      <Button type="submit" disabled={!chosen.length || !tag.trim()}>{t("tree.addTag")}</Button>
    </form>}
    <p id="tree-keys" className="sr-only">{t("tree.keys")}</p>
    {open && tree.nodes.get(open)?.entity && <EntitySheet key={open} campaignId={campaignId} id={open} table={table} name="tree"
      cached={tree.nodes.get(open)!.entity} revision={tree.nodes.get(open)!.entity!.version}
      close={() => { setOpen(undefined); container.current?.querySelector<HTMLElement>(`[data-tree-id="${open}"]`)?.focus(); }}
      actions={<div className="world-row">
        <Button icon="move" disabled={!canMove} title={offline ? t("journal.offline") : undefined}
          onClick={() => { if (canMove) { setMoving([open]); setOpen(undefined); } }}>{t("world.moveTo")}</Button>
      </div>} />}
    {canMove && movingEntities.length > 0 && <MoveDialog tree={tree} entities={movingEntities}
      onClose={() => setMoving(undefined)} onPick={target => {
        setMoving(undefined);
        if (movingEntities.length === 1 && !picked) move(movingEntities[0]!, target);
        else moveAll(movingEntities, target);
      }} />}
  </div>;
}

/** The non-drag path: choose the new place from a filtered list of valid targets. */
function MoveDialog({ tree, entities, onPick, onClose }: {
  tree: CampaignTree; entities: Entity[]; onPick: (target: string) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);
  const folded = fold(query.trim());
  const top = entities.every(entity => entity.type === "location") ? WORLD : UNPLACED;
  // A place is offered when every entry fits there; entries already there simply stay.
  const fits = (id: string) => {
    const checks = entities.map(entity => canDrop(tree, entity, id));
    return checks.some(check => check.ok) && checks.every(check => check.ok || check.reason === "same");
  };
  const options = [top, ...[...tree.nodes.values()].filter(node => node.entity).map(node => node.id)]
    .filter(fits)
    .map(id => ({ id, node: tree.nodes.get(id)!, trail: ancestorsOf(tree, id).reverse().filter(step => step !== WORLD) }))
    .filter(({ node }) => !folded || fold(nodeName(node)).includes(folded))
    .sort((a, b) => (a.node.entity ? 1 : 0) - (b.node.entity ? 1 : 0) || nodeName(a.node).localeCompare(nodeName(b.node)));
  return <dialog ref={dialog} className="ui-dialog anim-dialog tree-move-dialog" aria-labelledby="tree-move-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="world-heading">
      <h2 id="tree-move-title">{entities.length === 1 ? t("world.moveToTitle").replace("{name}", entities[0]!.name) : t("world.moveTo")}</h2>
      <IconButton icon="close" label={t("world.cancel")} onClick={onClose} />
    </header>
    <input type="search" autoFocus value={query} aria-label={t("tree.choose")} placeholder={t("tree.choose")}
      onChange={event => setQuery(event.target.value)} />
    <ul className="tree-move-options">
      {options.slice(0, 200).map(({ id, node, trail }) => <li key={id}>
        <button type="button" className="ui-button ui-ghost" onClick={() => onPick(id)}>
          <Icon name={node.entity ? entityIcon(node.entity.type) : id === WORLD ? "world" : "pin"} />
          <span>{id === WORLD ? t("world.moveRoot") : nodeName(node)}
            {trail.length > 0 && <small>{trail.map(step => nodeName(tree.nodes.get(step)!)).join(" › ")}</small>}</span>
        </button>
      </li>)}
    </ul>
    {options.length === 0 && <p>{t("tree.noMatches")}</p>}
  </dialog>;
}
