/**
 * Campaign tree: every place and what belongs to it, as one indented outline. Drag (or "Move to…") rewrites the
 * real field of each entity — see model.ts for which one.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import type { Entity, EntityType } from "@dmsp/shared";
import { useCurrentCampaign } from "../../../core/campaign-scope.js";
import { t } from "../../../core/i18n.js";
import {
  Badge, Button, Chip, EmptyState, Icon, IconButton, PageHeader, Skeleton, entityIcon, readStored, useToast, writeStored,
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
  const { campaignId, campaign } = useCurrentCampaign();
  return <section className={"world-feature tree-page" + (table ? " is-table" : "")}>
    <PageHeader icon="outline" title={t("tree.title")} eyebrow={campaign?.name} subtitle={t("tree.hint")} />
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
  const [query, setQuery] = useState("");
  const [types, setTypes] = useState<ReadonlySet<EntityType>>(new Set());
  const zoomKey = `dmsp.tree.zoom.${table ? "table" : "manage"}`;
  const [zoom, setZoom] = useState(() => Math.min(2, Math.max(0, Number(readStored(zoomKey) ?? 1) || 0)));
  const [focusId, setFocusId] = useState<string>(WORLD);
  const [open, setOpen] = useState<string>();
  const [moving, setMoving] = useState<string>();
  useEffect(() => {
    if (!canMove) setMoving(undefined);
  }, [canMove]);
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
    if (node.entity) setOpen(node.id);
    else toggle(node.id);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLElement && event.target.closest("button, input")) return;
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
        if (canMove && row.node.entity) { handled(); setMoving(row.node.id); }
        break;
    }
  }

  if (result.error) return <p role="alert">{result.error}</p>;
  if (!result.data) return <Skeleton />;

  const counts = new Map<EntityType, number>();
  for (const entity of entities) if (entity.deletedAt === null) counts.set(entity.type, (counts.get(entity.type) ?? 0) + 1);
  const chooseType = (type: EntityType) => {
    const next = new Set(types);
    if (next.has(type)) next.delete(type);
    else next.add(type);
    setTypes(next);
  };
  const changeZoom = (delta: number) => {
    const next = Math.min(2, Math.max(0, zoom + delta));
    setZoom(next);
    writeStored(zoomKey, String(next));
  };
  const hoverName = drag.hover.target ? tree.nodes.get(drag.hover.target) : undefined;

  return <div className="tree-layout">
    <div className="world-panel tree-toolbar" data-tree-sticky="">
      <label className="tree-search">
        <Icon name="search" />
        <input type="search" value={query} placeholder={t("tree.search")} aria-label={t("tree.search")}
          onChange={event => setQuery(event.target.value)} />
      </label>
      <div className="tree-actions">
        <Button icon="chevron-down" onClick={expandAll}>{t("tree.expandAll")}</Button>
        <Button icon="chevron-up" onClick={() => setOpenIds(new Set())}>{t("tree.collapseAll")}</Button>
        <span className="ui-segmented tree-zoom" role="group">
          <IconButton icon="minus" label={t("tree.zoomOut")} disabled={zoom === 0} onClick={() => changeZoom(-1)} />
          <IconButton icon="plus" label={t("tree.zoomIn")} disabled={zoom === 2} onClick={() => changeZoom(1)} />
        </span>
        {result.offline && <Badge tone="info" icon="info">{t("journal.offline")}</Badge>}
      </div>
      <div className="world-type-strip tree-types" role="group" aria-label={t("tree.types")}>
        <Chip selected={types.size === 0} onClick={() => setTypes(new Set())}>{t("world.all")}</Chip>
        {treeTypeOrder.filter(type => counts.get(type)).map(type => <Chip key={type} entity={type}
          selected={types.has(type)} onClick={() => chooseType(type)}>
          {typeGroup(type)} <span className="tree-chip-count">{counts.get(type)}</span>
        </Chip>)}
      </div>
    </div>
    <p className="tree-status" role="status">
      {dragged ? drag.hover.target ? drag.hover.ok
        ? t("tree.dropInto").replace("{place}", hoverName ? nodeName(hoverName) : "")
        : t(drag.hover.same ? "tree.alreadyHere" : "tree.cannotDrop") : dragged.name
        : filter.visible ? t("tree.matches").replace("{count}", String(filter.matches.size)) : ""}
    </p>
    {filter.visible && filter.matches.size === 0 && <EmptyState icon="search" title={t("tree.noMatches")} />}
    <div ref={treeRef} hidden={filter.visible && filter.matches.size === 0} role="tree" aria-label={t("tree.title")} aria-describedby="tree-keys"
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
        const count = t("tree.count").replace("{count}", String(node.children.length)).replace("{total}", String(node.total));
        return <div key={id} role="treeitem" data-tree-id={id} className={classes}
          aria-label={[nodeName(node), kind, node.children.length ? count : ""].filter(Boolean).join(", ")}
          aria-level={row.depth + 1} aria-setsize={row.size} aria-posinset={row.position}
          aria-expanded={row.branch ? row.expanded : undefined} aria-selected={id === open}
          tabIndex={id === focusRow ? 0 : -1} style={{ "--depth": row.depth } as CSSProperties}
          onFocus={() => setFocusId(id)}
          onPointerDown={canMove && entity ? event => drag.onPointerDown(event, id) : undefined}
          onClick={event => {
            if (drag.consumeClick() || (event.target as HTMLElement).closest("button")) return;
            setFocusId(id);
            activate(node);
          }}>
          <span className="tree-indent" aria-hidden="true" />
          {row.branch ? <button type="button" className="tree-toggle" tabIndex={-1} aria-hidden="true"
            onClick={() => { setFocusId(id); toggle(id); }}><Icon name="chevron-right" /></button>
            : <span className="tree-toggle" aria-hidden="true" />}
          <span className="tree-type" aria-hidden="true">
            <Icon name={entity ? entityIcon(entity.type) : id === WORLD ? "world" : "pin"} />
          </span>
          <span className="tree-name">{label}</span>
          <small className="tree-kind">{kind}</small>
          {node.children.length > 0 && <span className="tree-count" title={count}>{node.children.length}</span>}
          {entity && <IconButton icon="move" className="tree-move" tabIndex={-1}
            disabled={!canMove} title={offline ? t("journal.offline") : undefined}
            label={t("world.moveToTitle").replace("{name}", entity.name)} onClick={() => { if (canMove) setMoving(id); }} />}
        </div>;
      })}
    </div>
    <p id="tree-keys" className="tree-keys">{offline ? t("journal.offline") : t("tree.keys")}</p>
    {open && tree.nodes.get(open)?.entity && <EntitySheet key={open} campaignId={campaignId} id={open} table={table} name="tree"
      cached={tree.nodes.get(open)!.entity} revision={tree.nodes.get(open)!.entity!.version}
      close={() => { setOpen(undefined); container.current?.querySelector<HTMLElement>(`[data-tree-id="${open}"]`)?.focus(); }}
      actions={<div className="world-row">
        <Button icon="move" disabled={!canMove} title={offline ? t("journal.offline") : undefined}
          onClick={() => { if (canMove) setMoving(open); }}>{t("world.moveTo")}</Button>
      </div>} />}
    {canMove && moving && tree.nodes.get(moving)?.entity && <MoveDialog tree={tree} entity={tree.nodes.get(moving)!.entity!}
      onClose={() => setMoving(undefined)} onPick={target => {
        const entity = tree.nodes.get(moving)!.entity!;
        setMoving(undefined);
        move(entity, target);
      }} />}
  </div>;
}

/** The non-drag path: choose the new place from a filtered list of valid targets. */
function MoveDialog({ tree, entity, onPick, onClose }: {
  tree: CampaignTree; entity: Entity; onPick: (target: string) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);
  const folded = fold(query.trim());
  const top = entity.type === "location" ? WORLD : UNPLACED;
  const options = [top, ...[...tree.nodes.values()].filter(node => node.entity).map(node => node.id)]
    .filter(id => canDrop(tree, entity, id).ok)
    .map(id => ({ id, node: tree.nodes.get(id)!, trail: ancestorsOf(tree, id).reverse().filter(step => step !== WORLD) }))
    .filter(({ node }) => !folded || fold(nodeName(node)).includes(folded))
    .sort((a, b) => (a.node.entity ? 1 : 0) - (b.node.entity ? 1 : 0) || nodeName(a.node).localeCompare(nodeName(b.node)));
  return <dialog ref={dialog} className="ui-dialog anim-dialog tree-move-dialog" aria-labelledby="tree-move-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="world-heading">
      <h2 id="tree-move-title">{t("world.moveToTitle").replace("{name}", entity.name)}</h2>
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
