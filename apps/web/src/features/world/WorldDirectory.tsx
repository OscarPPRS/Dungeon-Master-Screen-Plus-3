import { useState } from "react";
import type { Entity, EntityType } from "@dmsp/shared";
import { Link } from "react-router-dom";
import { readStored, writeStored } from "../../core/ui/theme.js";
import { t } from "../../core/i18n.js";
import { Button, Card, CardGrid, Chip, Icon, IconButton, ViewToggle, entityIcon, useToast, useViewMode } from "../../core/ui/index.js";
import { RequestStatus, typeGroup, typeLabel, typeOrder } from "./controls.js";
import { EntityPicker } from "./EntityPicker.js";
import { EntityPortrait } from "./EntityPortrait.js";
import { entitiesPath, errorText, save, sortedByName, useRequest, worldUrl } from "./requests.js";

interface DirectoryProps {
  campaignId: string;
  current?: string;
  revision?: number;
  table?: boolean;
  onCreate?: (type: EntityType) => void;
  onMove?: () => void;
}

export const worldDragType = "application/x-dmsp-world-entry";

export function WorldDirectory({ campaignId, current, revision, table, onCreate, onMove }: DirectoryProps) {
  const storage = "dmsp.world.filter." + campaignId;
  const [type, setType] = useState<EntityType | "">(() =>
    typeOrder.find(option => option === readStored(storage)) ?? "");
  const [search, setSearch] = useState(() => readStored(storage + ".search") ?? "");
  const [view, setView] = useViewMode(table ? "world.tableDirectory" : "world.directory", "list");
  const [grouped, setGrouped] = useState(() => readStored(storage + ".grouped") === "yes");
  const [dropTarget, setDropTarget] = useState<string>();
  // Drag and drop needs a mouse; "Move to…" is the touch and keyboard path (and the only way back to the top level).
  const [moving, setMoving] = useState<string>();
  const toast = useToast();
  const path = entitiesPath(campaignId);
  const list = useRequest<Entity[]>(path, revision, true, 0, true);
  const params = new URLSearchParams({ q: search.trim() });
  const result = useRequest<Entity[]>(search.trim() ? path + "?" + params : null, revision, true, 150);
  const items = (search.trim() ? result : list)?.data;
  const entries = sortedByName(items?.filter(entity => !type || entity.type === type) ?? []);
  const all = sortedByName(list?.data ?? []);
  const byId = new Map(all.map(entry => [entry.id, entry]));
  const visible = new Set(entries.map(entry => entry.id));
  const groups = new Map<string | null, Entity[]>();

  for (const entity of entries) {
    for (let parent = entity.parentId; parent && !visible.has(parent); parent = byId.get(parent)?.parentId ?? null) {
      visible.add(parent);
    }
  }
  for (const entity of all) {
    if (!visible.has(entity.id)) continue;
    const parent = entity.parentId && byId.has(entity.parentId) ? entity.parentId : null;
    const siblings = groups.get(parent) ?? [];
    siblings.push(entity);
    groups.set(parent, siblings);
  }

  function link(entity: Entity, card = false) {
    return <Link to={worldUrl(campaignId, entity.id, table)} className={card ? "ui-card-link" : undefined}
      aria-current={entity.id === current ? "page" : undefined} draggable={!table}
      onDragEnd={() => setDropTarget(undefined)} onDragStart={table ? undefined : event => {
        event.dataTransfer.setData(worldDragType, entity.id);
        event.dataTransfer.effectAllowed = "copyMove";
      }}>{entity.name}</Link>;
  }

  async function move(entry: Entity, target: Entity | null) {
    if (entry.parentId === (target?.id ?? null)) return;
    for (let place: Entity | undefined = target ?? undefined; place; place = place.parentId ? byId.get(place.parentId) : undefined) {
      if (place.id === entry.id) {
        toast.error(t("world.moveIntoSelf"));
        return;
      }
    }
    try {
      const entryPath = path + "/" + entry.id;
      const updated = await save<Entity>(entryPath, { ...entry, parentId: target?.id ?? null }, true);
      onMove?.();
      toast.success(t("world.moved").replace("{entry}", entry.name).replace("{place}", target?.name ?? t("world.moveRoot")), {
        action: { label: t("world.undoMove"), onClick: async () => {
          try {
            await save(entryPath, { ...updated, parentId: entry.parentId }, true);
            onMove?.();
          } catch (error) {
            toast.error(errorText(error));
          }
        } },
      });
    } catch (error) {
      toast.error(errorText(error));
    }
  }

  function branch(parent: string | null) {
    return <ul className="world-tree">{groups.get(parent)?.map(entity => {
      const children = groups.get(entity.id);
      const content = <><Icon name={entityIcon(entity.type)} />{link(entity)}
        {entity.type === "location" && <small>{children?.length ?? 0}</small>}
        {onMove && <IconButton variant="ghost" icon="move" className="world-tree-move"
          label={t("world.moveToTitle").replace("{name}", entity.name)} aria-expanded={moving === entity.id}
          onClick={event => { event.preventDefault(); setMoving(moving === entity.id ? undefined : entity.id); }} />}</>;
      const mover = moving === entity.id && <div className="world-panel world-stack world-tree-mover">
        <strong>{t("world.moveToTitle").replace("{name}", entity.name)}</strong>
        <EntityPicker campaignId={campaignId} value={null} onChange={() => undefined} types={["location"]} excludeId={entity.id}
          label={t("world.moveTo")} autoFocus onSelect={target => { setMoving(undefined); void move(entity, target); }} />
        <div className="world-row">
          {entity.parentId && <Button icon="world" onClick={() => { setMoving(undefined); void move(entity, null); }}>{t("world.moveRoot")}</Button>}
          <Button variant="ghost" onClick={() => setMoving(undefined)}>{t("world.cancel")}</Button>
        </div>
      </div>;
      return <li key={entity.id} className={dropTarget === entity.id ? "world-drop-target" : undefined}
        onDragOver={onMove && entity.type === "location" ? event => {
          if (!event.dataTransfer.types.includes(worldDragType)) return;
          event.preventDefault();
          event.stopPropagation();
          setDropTarget(entity.id);
        } : undefined}
        onDragLeave={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(undefined);
        }}
        onDrop={onMove && entity.type === "location" ? event => {
          event.preventDefault();
          event.stopPropagation();
          setDropTarget(undefined);
          const entry = byId.get(event.dataTransfer.getData(worldDragType));
          if (entry) void move(entry, entity);
        } : undefined}>
        {children ? <details open><summary>{content}</summary>{mover}{branch(entity.id)}</details>
          : <><div className="world-tree-row">{content}</div>{mover}</>}
      </li>;
    })}</ul>;
  }

  function cards(entries: Entity[]) {
    return <CardGrid as="ul" view={view} min="10rem" className="world-directory-cards">{entries.map(entity => <Card
      key={entity.id} as="li" entity={entity.type} interactive selected={current === entity.id}
      icon={entityIcon(entity.type)} media={entity.imageAssetId && <EntityPortrait entity={entity} thumbnail />}
      title={link(entity, true)} meta={entity.parentId ? byId.get(entity.parentId)?.name : typeLabel(entity.type)}
    />)}</CardGrid>;
  }

  function chooseType(value: EntityType | "") {
    setType(value);
    writeStored(storage, value);
  }

  return <section className="world-panel world-browser" aria-label={t("world.reader.directory")}>
    <header className="world-directory-heading">
      <h2>{t("world.reader.directory")}</h2>
      {onCreate && <div className="world-row world-new-entry">
        <Button type="button" variant="primary" icon="plus" onClick={() => onCreate(type || "location")}>{t("world.newEntry")}</Button>
        <details className="world-overflow">
          <summary aria-label={t("world.type")}><Icon name="chevron-down" /></summary>
          <div className="world-panel world-stack world-type-menu">
            {typeOrder.map(option => <Button key={option} icon={entityIcon(option)} onClick={() => onCreate(option)}>{typeLabel(option)}</Button>)}
          </div>
        </details>
      </div>}
    </header>
    <input aria-label={t("world.search")} placeholder={t("world.search")} type="search" value={search}
      onChange={event => { setSearch(event.target.value); writeStored(storage + ".search", event.target.value); }} />
    <div className="world-type-strip" role="group" aria-label={t("world.filter")}>
      <Chip selected={type === ""} onClick={() => chooseType("")}>{t("world.all")}</Chip>
      {typeOrder.map(option => <Chip key={option} entity={option} selected={type === option} onClick={() => chooseType(option)}>
        <span aria-label={typeGroup(option)}><span className="world-filter-label">{typeGroup(option)}</span><span aria-hidden="true"> {all.filter(entry => entry.type === option).length}</span></span>
      </Chip>)}
    </div>
    <div className="world-row">
      <ViewToggle value={view} onChange={setView} options={["list", "cards"]} />
      <Button icon="tree" aria-pressed={view === "grid"} onClick={() => setView("grid")}>{t("world.tree")}</Button>
      {view !== "grid" && !type && <Chip selected={grouped} onClick={() => {
        setGrouped(!grouped);
        writeStored(storage + ".grouped", grouped ? "no" : "yes");
      }}>{t("world.groupByType")}</Chip>}
    </div>
    <RequestStatus result={search.trim() ? result : list} empty={!entries.length} />
    {entries.length > 0 && (view === "grid" ? branch(null) :
      grouped && !type ? typeOrder.map(category => {
        const members = entries.filter(entry => entry.type === category);
        return members.length > 0 && <section className="world-directory-group" key={category}>
          <h3>{typeGroup(category)}</h3>
          {cards(members)}
        </section>;
      }) : cards(entries))}

  </section>;
}
