import { useMemo, useState } from "react";
import type { Entity, EntityIndexEntry, EntityType } from "@dmsp/shared";
import { Link } from "react-router-dom";
import { readStored, writeStored } from "../../core/ui/theme.js";
import { t } from "../../core/i18n.js";
import { Button, Card, CardGrid, Chip, ViewToggle, entityIcon, useViewMode } from "../../core/ui/index.js";
import { useSavedCampaign } from "../../table-mode/campaign-data.js";
import type { CampaignSyncState } from "../../sync/types.js";
import { RequestStatus, typeGroup, typeOrder } from "./controls.js";
import { EntityPortrait } from "./EntityPortrait.js";
import { useDirectoryFilter } from "./directory-filter.js";
import { entityIndexPath, sortedByName, useRequest, worldUrl } from "./requests.js";

interface DirectoryProps {
  campaignId: string;
  current?: string;
  revision?: number;
  table?: boolean;
  onCreate?: (type: EntityType) => void;
}

export const worldDragType = "application/x-dmsp-world-entry";

function savedIndex(saved: CampaignSyncState): EntityIndexEntry[] {
  const entities = Object.values(saved.records).filter(item => item.table === "entities" && item.record.deletedAt === null)
    .map(item => item.record as unknown as Entity);
  const names = new Map(entities.map(entity => [entity.id, entity.name]));
  return entities.map(entity => ({ ...entity, parentName: (entity.parentId && names.get(entity.parentId)) || null }));
}

export function WorldDirectory({ campaignId, current, revision, table, onCreate }: DirectoryProps) {
  const { filter, query, types, search, setSearch, setTypes } = useDirectoryFilter(current);
  const [view, setView] = useViewMode(table ? "world.tableDirectory" : "world.directory", "list");
  const groupedKey = "dmsp.world.filter." + campaignId + ".grouped";
  const [grouped, setGrouped] = useState(() => readStored(groupedKey) === "yes");
  const list = useRequest<EntityIndexEntry[]>(entityIndexPath(campaignId), revision, true, 0, true);
  const found = useRequest<EntityIndexEntry[]>(query ? entityIndexPath(campaignId, { q: query }) : null, revision, true);
  // Table falls back to the copy saved on the device.
  const saved = useSavedCampaign(table && (list?.error || found?.error) ? campaignId : null);
  const offline = useMemo(() => saved && savedIndex(saved), [saved]);
  const result = offline?.length
    ? { error: undefined, data: offline.filter(entity => entity.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())) }
    : query ? found : list;
  const sorted = useMemo(() => sortedByName(result?.data ?? []), [result?.data]);
  const entries = types.length ? sorted.filter(entity => types.includes(entity.type)) : sorted;

  function link(entity: EntityIndexEntry) {
    return <Link to={worldUrl(campaignId, entity.id, table) + filter} className="ui-card-link"
      aria-current={entity.id === current ? "page" : undefined} draggable={!table} onDragStart={table ? undefined : event => {
        event.dataTransfer.setData(worldDragType, entity.id);
        event.dataTransfer.effectAllowed = "copyMove";
      }}>{entity.name}</Link>;
  }

  function cards(entries: EntityIndexEntry[]) {
    return <CardGrid as="ul" view={view} min="10rem" className="world-directory-cards">{entries.map(entity => <Card
      key={entity.id} as="li" entity={entity.type} interactive selected={current === entity.id}
      icon={entityIcon(entity.type)} media={entity.imageAssetId && <EntityPortrait entity={entity} thumbnail />}
      title={link(entity)} meta={entity.parentName}
    />)}</CardGrid>;
  }

  return <section className="world-panel world-browser" aria-label={t("world.reader.directory")}>
    <header className="world-directory-heading">
      <h2>{t("world.reader.directory")}</h2>
      {onCreate && <Button variant="primary" icon="plus" onClick={() => onCreate(types[0] ?? "location")}>{t("world.newEntry")}</Button>}
    </header>
    <input aria-label={t("world.search")} placeholder={t("world.search")} type="search" value={search}
      onChange={event => setSearch(event.target.value)} />
    <div className="world-type-strip" role="group" aria-label={t("world.filter")}>
      <Chip selected={!types.length} onClick={() => setTypes([])}>{t("world.all")}</Chip>
      {typeOrder.map(option => <Chip key={option} entity={option} selected={types.includes(option)} onClick={() => setTypes([option])}>
        {typeGroup(option)}
      </Chip>)}
    </div>
    <div className="world-row">
      <ViewToggle value={view} onChange={setView} options={["list", "cards"]} />
      {!types.length && <Chip selected={grouped} onClick={() => {
        setGrouped(!grouped);
        writeStored(groupedKey, grouped ? "no" : "yes");
      }}>{t("world.groupByType")}</Chip>}
    </div>
    <RequestStatus result={result} empty={!entries.length} />
    {entries.length > 0 && (grouped && !types.length ? typeOrder.map(category => {
        const members = entries.filter(entry => entry.type === category);
        return members.length > 0 && <section className="world-directory-group" key={category}>
          <h3>{typeGroup(category)}</h3>
          {cards(members)}
        </section>;
      }) : cards(entries))}

  </section>;
}
