import { useState } from "react";
import type { Entity, EntityType } from "@dmsp/shared";
import { Link } from "react-router-dom";
import { readStored, writeStored } from "../../core/ui/theme.js";
import { t } from "../../core/i18n.js";
import { Button, Card, CardGrid, Chip, ViewToggle, entityIcon, useViewMode } from "../../core/ui/index.js";
import { useSavedCampaign } from "../../table-mode/campaign-data.js";
import { RequestStatus, typeGroup, typeOrder } from "./controls.js";
import { EntityPortrait } from "./EntityPortrait.js";
import { entitiesPath, sortedByName, useRequest, worldUrl } from "./requests.js";

interface DirectoryProps {
  campaignId: string;
  current?: string;
  revision?: number;
  table?: boolean;
  onCreate?: (type: EntityType) => void;
}

export const worldDragType = "application/x-dmsp-world-entry";

export function WorldDirectory({ campaignId, current, revision, table, onCreate }: DirectoryProps) {
  const storage = "dmsp.world.filter." + campaignId;
  const [type, setType] = useState<EntityType | "">(() =>
    typeOrder.find(option => option === readStored(storage)) ?? "");
  const [search, setSearch] = useState(() => readStored(storage + ".search") ?? "");
  const [view, setView] = useViewMode(table ? "world.tableDirectory" : "world.directory", "list");
  const [grouped, setGrouped] = useState(() => readStored(storage + ".grouped") === "yes");
  const path = entitiesPath(campaignId);
  const online = useRequest<Entity[]>(path, revision, true, 0, true);
  // Table falls back to the copy saved on the device.
  const saved = useSavedCampaign(table && online?.error ? campaignId : null);
  const offline = saved && Object.values(saved.records).filter(item => item.table === "entities" && item.record.deletedAt === null)
    .map(item => item.record as unknown as Entity);
  const list = offline?.length ? { data: offline, error: undefined } : online;
  const params = new URLSearchParams({ q: search.trim() });
  const found = useRequest<Entity[]>(search.trim() && !offline?.length ? path + "?" + params : null, revision, true, 150);
  const result = offline?.length ? { error: undefined, data: offline.filter(entity =>
    entity.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) } : found;
  const items = (search.trim() ? result : list)?.data;
  const entries = sortedByName(items?.filter(entity => !type || entity.type === type) ?? []);
  const byId = new Map(list?.data?.map(entry => [entry.id, entry]));

  function link(entity: Entity, card = false) {
    return <Link to={worldUrl(campaignId, entity.id, table)} className={card ? "ui-card-link" : undefined}
      aria-current={entity.id === current ? "page" : undefined} draggable={!table} onDragStart={table ? undefined : event => {
        event.dataTransfer.setData(worldDragType, entity.id);
        event.dataTransfer.effectAllowed = "copyMove";
      }}>{entity.name}</Link>;
  }

  function cards(entries: Entity[]) {
    return <CardGrid as="ul" view={view} min="10rem" className="world-directory-cards">{entries.map(entity => <Card
      key={entity.id} as="li" entity={entity.type} interactive selected={current === entity.id}
      icon={entityIcon(entity.type)} media={entity.imageAssetId && <EntityPortrait entity={entity} thumbnail />}
      title={link(entity, true)} meta={entity.parentId ? byId.get(entity.parentId)?.name : undefined}
    />)}</CardGrid>;
  }

  function chooseType(value: EntityType | "") {
    setType(value);
    writeStored(storage, value);
  }

  return <section className="world-panel world-browser" aria-label={t("world.reader.directory")}>
    <header className="world-directory-heading">
      <h2>{t("world.reader.directory")}</h2>
      {onCreate && <Button variant="primary" icon="plus" onClick={() => onCreate(type || "location")}>{t("world.newEntry")}</Button>}
    </header>
    <input aria-label={t("world.search")} placeholder={t("world.search")} type="search" value={search}
      onChange={event => { setSearch(event.target.value); writeStored(storage + ".search", event.target.value); }} />
    <div className="world-type-strip" role="group" aria-label={t("world.filter")}>
      <Chip selected={type === ""} onClick={() => chooseType("")}>{t("world.all")}</Chip>
      {typeOrder.map(option => <Chip key={option} entity={option} selected={type === option} onClick={() => chooseType(option)}>
        {typeGroup(option)}
      </Chip>)}
    </div>
    <div className="world-row">
      <ViewToggle value={view} onChange={setView} options={["list", "cards"]} />
      {!type && <Chip selected={grouped} onClick={() => {
        setGrouped(!grouped);
        writeStored(storage + ".grouped", grouped ? "no" : "yes");
      }}>{t("world.groupByType")}</Chip>}
    </div>
    <RequestStatus result={search.trim() ? result : list} empty={!entries.length} />
    {entries.length > 0 && (grouped && !type ? typeOrder.map(category => {
        const members = entries.filter(entry => entry.type === category);
        return members.length > 0 && <section className="world-directory-group" key={category}>
          <h3>{typeGroup(category)}</h3>
          {cards(members)}
        </section>;
      }) : cards(entries))}

  </section>;
}
