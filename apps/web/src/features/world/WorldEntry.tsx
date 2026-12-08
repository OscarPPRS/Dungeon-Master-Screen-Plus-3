import type { Entity, NameCulture, ZoneProfile } from "@dmsp/shared";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { t } from "../../core/i18n.js";
import { ZoneTableNames } from "../tables/ZoneTablePicker.js";
import { ClocksPanel } from "../world-clock/ClocksPanel.js";
import { EntityPortrait } from "./EntityPortrait.js";
import MarkdownPreview from "./MarkdownPreview.js";
import { CultureName, EntryDetails, Facts, RelatedLink } from "./WorldEntryDetails.js";
import { RequestStatus, fieldLabel, optionLabel, typeLabel } from "./controls.js";
import { worldReaderMessages as copy } from "./messages.js";
import { entitiesPath, sortedByName, useRequest, worldUrl } from "./requests.js";
import "./world.css";

export function WorldEntry({ entity, table, revision, action, cultures }: {
  entity: Entity; table?: boolean; revision?: number; action?: ReactNode; cultures?: NameCulture[];
}) {
  const { campaignId, id, type } = entity;
  const context = { campaignId, table, revision };
  const path = entitiesPath(campaignId) + "/" + encodeURIComponent(id);
  const ancestors = useRequest<Entity[]>(entity.parentId ? path + "/ancestors" : null, revision);
  const children = useRequest<Entity[]>(type === "location" ? path + "/children" : null, revision);
  const backlinks = useRequest<{ entity: Entity; labels: string[] }[]>(path + "/backlinks", revision);
  const zone = useRequest<ZoneProfile>(type === "location" ? path + "/zone" : null, revision);

  return <article className="world-feature world-reader">
    <header className="world-panel world-entry-header">
      <EntityPortrait entity={entity} />
      <div className="world-entry-title">
        <p className="world-entry-type">{typeLabel(type)}{type === "location" && " · " + optionLabel(entity.data.kind)}</p>
        <h2>{entity.name}</h2>
        {entity.parentId ? <nav className="world-ancestry" aria-label={t("world.breadcrumb")}>
          <RequestStatus result={ancestors} />
          {ancestors?.data?.length === 0 && <span>{t("world.unavailable")}</span>}
          {!!ancestors?.data?.length && <ol>{[...ancestors.data].reverse().map(place => <li key={place.id}>
            <Link to={worldUrl(campaignId, place.id, table)}>{place.name}</Link>
          </li>)}</ol>}
        </nav> : <p className="world-muted">{copy.missingLocation}</p>}
        {entity.summary && <p className="world-entry-summary">{entity.summary}</p>}
        {!!entity.tags.length && <ul className="world-entry-tags" aria-label={copy.tags}>{entity.tags.map((tag, index) =>
          <li className="world-chip" key={index}>{tag}</li>)}</ul>}
      </div>
      {action && <div className="world-entry-action">{action}</div>}
    </header>
    <EntryDetails entity={entity} context={context} cultures={cultures} />
    {!!entity.body.trim() && <section className="world-panel world-stack">
      <h3>{copy.notes}</h3>
      <MarkdownPreview campaignId={campaignId} body={entity.body} table={table} />
    </section>}
    {type === "location" && <section className="world-panel world-stack">
      <h3>{copy.effectiveZone}</h3>
      <RequestStatus result={zone} />
      {zone?.data && <Facts values={{
        biome: zone.data.biome,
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
      {type === "location" && <section className="world-panel world-stack">
        <h3>{t("world.contains")}</h3>
        <RequestStatus result={children} empty={!children?.data?.length} />
        {!!children?.data?.length && <ul className="world-links">
          {sortedByName(children.data).map(child => <EntityRow key={child.id} entity={child} table={table} />)}
        </ul>}
      </section>}
      <section className="world-panel world-stack">
        <h3>{t("world.backlinks")}</h3>
        <RequestStatus result={backlinks} empty={!backlinks?.data?.length} />
        {!!backlinks?.data?.length && <ul className="world-links">
          {[...backlinks.data].sort((a, b) => a.entity.name.localeCompare(b.entity.name)).map(({ entity, labels }) =>
            <EntityRow key={entity.id} entity={entity} table={table} labels={labels} />)}
        </ul>}
      </section>
    </div>
  </article>;
}

function EntityRow({ entity, table, labels }: { entity: Entity; table?: boolean; labels?: string[] }) {
  return <li>
    <Link to={worldUrl(entity.campaignId, entity.id, table)} className="world-related-row">
      <EntityPortrait entity={entity} thumbnail />
      <span>{entity.name}<small>{typeLabel(entity.type)}{labels?.length ? " · " + labels.join(", ") : ""}</small></span>
    </Link>
  </li>;
}
