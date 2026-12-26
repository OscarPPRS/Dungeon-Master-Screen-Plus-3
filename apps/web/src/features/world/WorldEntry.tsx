import { BUILTIN_BIOMES, type Entity, type EntityIndexEntry, type NameCulture, type ZoneProfile } from "@dmsp/shared";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Card, CardGrid, Chip, IconButton, ViewToggle, entityIcon, useViewMode } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";
import { ZoneTableNames } from "../tables/ZoneTablePicker.js";
import { ClocksPanel } from "../world-clock/ClocksPanel.js";
import { EntityDatesPanel } from "../world-clock/EntityDates.js";
import { EntityPortrait } from "./EntityPortrait.js";
import { CultureName, EntryDetails, Facts, RelatedLink } from "./WorldEntryDetails.js";
import { RequestStatus, fieldLabel, optionLabel, typeGroup, typeOrder, typeLabel } from "./controls.js";
import { entitiesPath, sortedByName, useRequest, worldUrl } from "./requests.js";
import "./world.css";

const MarkdownPreview = lazy(() => import("./MarkdownPreview.js"));

export function WorldEntry({ entity, table, revision, action, cultures, onAddHere }: {
  entity: Entity; table?: boolean; revision?: number; action?: ReactNode; onAddHere?: () => void; cultures?: NameCulture[];
}) {
  const { campaignId, id, type } = entity;
  const splitNpc = table && type === "npc";
  const context = { campaignId, table, revision };
  const path = entitiesPath(campaignId) + "/" + encodeURIComponent(id);
  const ancestors = useRequest<Entity[]>(entity.parentId ? path + "/ancestors" : null, revision);
  const relations = useRequest<Record<"members" | "owners" | "carried" | "residents", Entity[]>>(
    ["location", "npc", "pc", "faction"].includes(type) ? path + "/relations" : null, revision,
  );
  const backlinks = useRequest<{ entity: EntityIndexEntry; labels: string[] }[]>(path + "/backlinks", revision);
  const zone = useRequest<ZoneProfile>(type === "location" ? path + "/zone" : null, revision);

  return <article className="world-feature world-reader">
    <header className="world-panel world-entry-header">
      <EntityPortrait entity={entity} thumbnail={!entity.imageAssetId} />
      <div className="world-entry-title">
        <p className="world-entry-type">{type === "location" ? optionLabel(entity.data.kind) : typeLabel(type)}</p>
        <h2>{entity.name}</h2>
        {entity.parentId ? <nav className="world-ancestry" aria-label={t("world.breadcrumb")}>
          <RequestStatus result={ancestors} />
          {ancestors?.data?.length === 0 && <span>{t("world.unavailable")}</span>}
          {!!ancestors?.data?.length && <ol>{[...ancestors.data].reverse().map(place => <li key={place.id}>
            <Link to={worldUrl(campaignId, place.id, table)}>{place.name}</Link>
          </li>)}</ol>}
        </nav> : null}
        {entity.summary && <p className="world-entry-summary">{entity.summary}</p>}
        {!!entity.tags.length && <ul className="world-entry-tags" aria-label={t("world.reader.tags")}>{entity.tags.map((tag, index) =>
          <li className="world-chip" key={index}>{tag}</li>)}</ul>}
      </div>
      {action && <div className="world-entry-action">{action}</div>}
    </header>
    <EntryDetails entity={entity} context={context} cultures={cultures} npcPart={splitNpc ? "facts" : undefined} />
    {"dates" in entity.data && entity.data.dates.length > 0 &&
      <EntityDatesPanel key={entity.version} campaignId={campaignId} dates={entity.data.dates} npc={type === "npc"} />}
    {!!entity.body.trim() && <section className="world-panel world-stack">
      <h3>{t("world.reader.notes")}</h3>
      <Suspense fallback={<p role="status">{t("world.loading")}</p>}>
        <MarkdownPreview campaignId={campaignId} body={entity.body} table={table} />
      </Suspense>
    </section>}
    {splitNpc && <EntryDetails entity={entity} context={context} cultures={cultures} npcPart="relations" />}
    {type === "location" && <section className="world-panel world-stack">
      <h3>{t("world.reader.effectiveZone")}</h3>
      <RequestStatus result={zone} />
      {zone?.data && <Facts values={{
        biome: BUILTIN_BIOMES.some(biome => biome === zone.data?.biome) ? optionLabel(zone.data.biome) : zone.data.biome,
        danger: optionLabel(zone.data.danger),
        wealth: optionLabel(zone.data.wealth),
        civilization: optionLabel(zone.data.civilization),
        dominantFactionId: zone.data.dominantFactionId && <RelatedLink {...context} id={zone.data.dominantFactionId} />,
        nameCultureId: zone.data.nameCultureId && <CultureName {...context} id={zone.data.nameCultureId} cultures={cultures} />,
        tone: zone.data.tone.join(", "),
        tableIds: zone.data.tableIds.length > 0 && <ZoneTableNames campaignId={campaignId} ids={zone.data.tableIds} />,
      }} />}
    </section>}
    {(type === "faction" || type === "threat") &&
      <ClocksPanel key={id} campaignId={campaignId} entityId={id} />}
    <div className="world-entry-relations">
      {type === "location" && <Here {...context} id={id} onAddHere={onAddHere} />}
      {["location", "npc", "pc", "faction"].includes(type) && <RequestStatus result={relations} />}
      {([
        ["members", "world.members"], ["owners", "world.owns"], ["carried", "world.carries"], ["residents", "world.residents"],
      ] as const).map(([relation, key]) => {
        const entries = relations?.data?.[relation];
        return entries?.length ? <section key={relation} className="world-panel world-stack">
          <h3>{t(relation === "carried" && type === "location" ? "world.itemsHere" : key)}</h3>
          <CardGrid as="ul" min="10rem">{sortedByName(entries).map(entry => <RelatedCard key={entry.id} entity={entry} table={table} />)}</CardGrid>
        </section> : null;
      })}
      {backlinks?.data?.length !== 0 && <section className="world-panel world-stack">
        <h3>{t("world.mentionedInNotes")}</h3>
        <RequestStatus result={backlinks} />
        {!!backlinks?.data?.length && <ul className="world-links">
          {[...backlinks.data].sort((a, b) => a.entity.name.localeCompare(b.entity.name)).map(({ entity: source, labels }) =>
            <EntityRow key={source.id} entity={source} table={table}
              labels={[...new Set(labels)].filter(label => label.trim() !== entity.name.trim())} />)}
        </ul>}
      </section>}
    </div>
  </article>;
}

function EntityRow({ entity, table, labels }: { entity: EntityIndexEntry; table?: boolean; labels?: string[] }) {
  return <li>
    <Link to={worldUrl(entity.campaignId, entity.id, table)} className="world-related-row">
      <EntityPortrait entity={entity} thumbnail />
      <span>{entity.name}<small>{typeLabel(entity.type)}{labels?.length ? ", " + labels.map(label => t("world.backlinkLabel").replace("{label}", label)).join(", ") : ""}</small></span>
    </Link>
  </li>;
}


function Here({ campaignId, id, table, revision, onAddHere }: {
  campaignId: string; id: string; table?: boolean; revision?: number; onAddHere?: () => void;
}) {
  const [recursive, setRecursive] = useState(false);
  const [filter, setFilter] = useState<Entity["type"]>();
  const [view, setView] = useViewMode("world.here", "list");
  const children = useRequest<Entity[]>(entitiesPath(campaignId) + "/" + encodeURIComponent(id) +
    "/children" + (recursive ? "?depth=all" : ""), revision);
  const items = children?.data ?? [];
  const parents = new Map(items.map(item => [item.id, item.name]));
  const filtered = sortedByName(filter ? items.filter(item => item.type === filter) : items);

  return <section className="world-panel world-stack world-here">
    <div className="world-heading">
      <h3>{t("world.here")}</h3>
      {onAddHere && <IconButton icon="plus" onClick={onAddHere} label={t("world.addHere")} />}
    </div>
    <div className="world-row">
      <Chip selected={!recursive} onClick={() => setRecursive(false)}>{t("world.direct")}</Chip>
      <Chip selected={recursive} onClick={() => setRecursive(true)}>{t("world.inside")}</Chip>
      <ViewToggle value={view} onChange={setView} options={["list", "cards"]} />
    </div>
    <div className="world-type-strip">
      <Chip selected={!filter} onClick={() => setFilter(undefined)}>{t("world.all")}</Chip>
      {typeOrder.map(type => {
        const count = items.filter(item => item.type === type).length;
        return count || filter === type ? <Chip key={type} entity={type} selected={filter === type}
          onClick={() => setFilter(type)}>{typeGroup(type)}</Chip> : null;
      })}
    </div>
    <RequestStatus result={children} empty={!filtered.length} />
    {!!filtered.length && <CardGrid as="ul" view={view} min="10rem">{filtered.map(entity =>
      <RelatedCard key={entity.id} entity={entity} table={table}
        parent={entity.parentId && entity.parentId !== id ? parents.get(entity.parentId) : undefined} />)}
    </CardGrid>}
  </section>;
}

function RelatedCard({ entity, table, parent }: { entity: Entity; table?: boolean; parent?: string }) {
  return <Card as="li" interactive entity={entity.type} icon={entityIcon(entity.type)}
    media={entity.imageAssetId && <EntityPortrait entity={entity} thumbnail />}
    title={<Link className="ui-card-link" to={worldUrl(entity.campaignId, entity.id, table)}>{entity.name}</Link>}
    meta={parent ? t("world.insideParent").replace("{name}", parent) : typeLabel(entity.type)} />;
}
