import { useMemo, useState } from "react";
import type { Entity, EntityIndexEntry } from "@dmsp/shared";
import { Link } from "react-router-dom";
import { readStored, writeStored } from "../../core/ui/theme.js";
import { t } from "../../core/i18n.js";
import { Card, CardGrid, Chip, IconButton, ViewToggle, useViewMode } from "../../core/ui/index.js";
import { useSavedCampaign } from "../../table-mode/campaign-data.js";
import type { CampaignSyncState } from "../../sync/types.js";
import { RequestStatus, typeGroup, typeOrder } from "./controls.js";
import { entityMark, entityMeta } from "./EntityRow.js";
import { useDirectoryFilter } from "./directory-filter.js";
import { entityIndexPath, sortedByName, useRequest, worldUrl } from "./requests.js";

interface DirectoryProps {
  campaignId: string;
  current?: string;
  revision?: number;
  table?: boolean;
}

export const worldDragType = "application/x-dmsp-world-entry";

function savedIndex(saved: CampaignSyncState): EntityIndexEntry[] {
  const entities = Object.values(saved.records).filter(item => item.table === "entities" && item.record.deletedAt === null)
    .map(item => item.record as unknown as Entity);
  const names = new Map(entities.map(entity => [entity.id, entity.name]));
  return entities.map(entity => ({ ...entity, parentName: (entity.parentId && names.get(entity.parentId)) || null }));
}

export function WorldDirectory({ campaignId, current, revision, table }: DirectoryProps) {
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

  // In a list of one type the type is already said, so the second line is just the place.
  const mixed = types.length !== 1 && !grouped;
  function cards(entries: EntityIndexEntry[]) {
    return <CardGrid as="ul" view={view} min="9rem" animate={false} className="world-directory-cards">{entries.map(entity => <Card
      key={entity.id} as="li" {...entityMark(entity)} cover={view === "cards"} interactive selected={current === entity.id}
      title={link(entity)} meta={mixed ? entityMeta(entity.type, entity.parentName) : entity.parentName}
    />)}</CardGrid>;
  }

  return <section className="world-browser" aria-label={t("world.reader.directory")}>
    <div className="world-directory-tools">
      <input aria-label={t("world.search")} placeholder={t("world.search")} type="search" value={search}
        onChange={event => setSearch(event.target.value)} />
      <IconButton icon="layers" label={t("world.groupByType")} pressed={grouped} onClick={() => {
        setGrouped(!grouped);
        writeStored(groupedKey, grouped ? "no" : "yes");
      }} />
      <ViewToggle value={view} onChange={setView} />
    </div>
    <div className="world-type-strip" role="group" aria-label={t("world.filter")}>
      <Chip selected={!types.length} onClick={() => setTypes([])}>{t("world.all")}</Chip>
      {typeOrder.map(option => <Chip key={option} selected={types.includes(option)} onClick={() => setTypes([option])}>
        {typeGroup(option)}
      </Chip>)}
    </div>
    <div className="world-directory-list">
      <RequestStatus result={result} empty={!entries.length} />
      {entries.length > 0 && (grouped && !types.length ? typeOrder.map(category => {
        const members = entries.filter(entry => entry.type === category);
        return members.length > 0 && <section className="world-directory-group" key={category}>
          <h3>{typeGroup(category)}</h3>
          {cards(members)}
        </section>;
      }) : cards(entries))}
    </div>
  </section>;
}
