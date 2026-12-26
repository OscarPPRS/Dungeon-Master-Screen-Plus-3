import { BUILTIN_BIOMES, type Entity, type EntityIndexEntry, type NameCulture, type ZoneProfile } from "@dmsp/shared";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button, Card, CardGrid, Chip, IconButton, Mark, ViewToggle, useViewMode } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";
import { ZoneTableNames } from "../tables/ZoneTablePicker.js";
import { ClocksPanel } from "../world-clock/ClocksPanel.js";
import { EntityDatesPanel } from "../world-clock/EntityDates.js";
import { EntityRow, entityMark, entityMeta } from "./EntityRow.js";
import { CultureName, EntryDetails, Facts, RelatedLink } from "./WorldEntryDetails.js";
import { withoutImage } from "./mentions.js";
import { RequestStatus, optionLabel, typeGroup, typeOrder, typeLabel } from "./controls.js";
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
  const kind = type === "location" ? optionLabel(entity.data.kind) : typeLabel(type);
  // The entry's own photo is on the page once: a square in the header that opens to the whole picture in place.
  const [fullCover, setFullCover] = useState<string>();
  const notes = withoutImage(entity.body, entity.imageAssetId);

  return <article className="world-feature world-reader">
    <header className="world-entry-header">
      {entity.imageAssetId
        ? <button type="button" className="world-cover-toggle" aria-expanded={fullCover === id} onClick={() => setFullCover(fullCover === id ? undefined : id)}>
          <Mark {...entityMark(entity)} alt={entity.name} className="world-cover" />
        </button>
        : <Mark {...entityMark(entity)} />}
      <div className="world-entry-title">
        <h2>{entity.name}</h2>
        <div className="world-entry-place">
          <span>{entity.parentId ? t("world.typeIn").replace("{type}", kind).replace("{place}", "") : kind}</span>
          {entity.parentId && <nav className="world-ancestry" aria-label={t("world.breadcrumb")}>
            {ancestors?.error && <RequestStatus result={ancestors} />}
            {ancestors?.data?.length === 0 && <span>{t("world.unavailable")}</span>}
            {!!ancestors?.data?.length && <ol>{[...ancestors.data].reverse().map(place => <li key={place.id}>
              <Link to={worldUrl(campaignId, place.id, table)}>{place.name}</Link>
            </li>)}</ol>}
          </nav>}
        </div>
        {entity.summary && <p className="world-entry-summary">{entity.summary}</p>}
        {!!entity.tags.length && <ul className="world-entry-tags" aria-label={t("world.reader.tags")}>{entity.tags.map((tag, index) =>
          <li className="ui-chip" key={index}><span className="ui-chip-main">{tag}</span></li>)}</ul>}
      </div>
      {action && <div className="world-entry-action">{action}</div>}
    </header>
    <EntryDetails entity={entity} context={context} cultures={cultures} npcPart={splitNpc ? "facts" : undefined} />
    {"dates" in entity.data && entity.data.dates.length > 0 &&
      <EntityDatesPanel key={entity.version} campaignId={campaignId} dates={entity.data.dates} npc={type === "npc"} />}
    {!!notes.trim() && <section className="world-stack">
      <h3>{t("world.reader.notes")}</h3>
      <Suspense fallback={<p role="status">{t("world.loading")}</p>}>
        <MarkdownPreview campaignId={campaignId} body={notes} table={table} />
      </Suspense>
    </section>}
    {splitNpc && <EntryDetails entity={entity} context={context} cultures={cultures} npcPart="relations" />}
    {type === "location" && <section className="world-stack">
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
    {type === "location" && <Here {...context} id={id} onAddHere={onAddHere} />}
    {["location", "npc", "pc", "faction"].includes(type) && <RequestStatus result={relations} />}
    {([
      ["members", "world.members"], ["owners", "world.owns"], ["carried", "world.carries"], ["residents", "world.residents"],
    ] as const).map(([relation, key]) => {
      const entries = relations?.data?.[relation];
      return entries?.length ? <section key={relation}>
        <h3>{t(relation === "carried" && type === "location" ? "world.itemsHere" : key)}</h3>
        <ul className="ui-rows world-entry-rows">{sortedByName(entries).map(entry =>
          <EntityRow key={entry.id} entity={entry} table={table} />)}</ul>
      </section> : null;
    })}
    {backlinks?.data?.length !== 0 && <section>
      <h3>{t("world.mentionedInNotes")}</h3>
      <RequestStatus result={backlinks} />
      {!!backlinks?.data?.length && <ul className="ui-rows world-entry-rows">
        {[...backlinks.data].sort((a, b) => a.entity.name.localeCompare(b.entity.name)).map(({ entity: source, labels }) =>
          <EntityRow key={source.id} entity={source} table={table} meta={[typeLabel(source.type),
            ...[...new Set(labels)].filter(label => label.trim() !== entity.name.trim())
              .map(label => t("world.backlinkLabel").replace("{label}", label))].join(", ")} />)}
      </ul>}
    </section>}
  </article>;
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
  const present = typeOrder.filter(type => type === filter || items.some(item => item.type === type));

  return <section className="world-stack">
    <div className="world-row">
      <h3>{t("world.here")}</h3>
      {onAddHere && <IconButton icon="plus" onClick={onAddHere} label={t("world.addHere")} />}
      <div className="ui-segmented world-here-depth" role="group" aria-label={t("world.here")}>
        <Button variant="ghost" aria-pressed={!recursive} onClick={() => setRecursive(false)}>{t("world.direct")}</Button>
        <Button variant="ghost" aria-pressed={recursive} onClick={() => setRecursive(true)}>{t("world.inside")}</Button>
      </div>
      <ViewToggle value={view} onChange={setView} />
    </div>
    {present.length > 1 && <div className="world-type-strip" role="group" aria-label={t("world.filter")}>
      <Chip selected={!filter} onClick={() => setFilter(undefined)}>{t("world.all")}</Chip>
      {present.map(type => <Chip key={type} selected={filter === type} onClick={() => setFilter(type)}>{typeGroup(type)}</Chip>)}
    </div>}
    <RequestStatus result={children} empty={!filtered.length} />
    {!!filtered.length && <CardGrid as="ul" view={view} min="9rem" animate={false} className="world-entry-rows">{filtered.map(entity =>
      <Card key={entity.id} as="li" interactive {...entityMark(entity)} cover={view === "cards"}
        title={<Link className="ui-card-link" to={worldUrl(campaignId, entity.id, table)}>{entity.name}</Link>}
        meta={entityMeta(entity.type, entity.parentId && entity.parentId !== id ? parents.get(entity.parentId) : undefined)} />)}
    </CardGrid>}
  </section>;
}
