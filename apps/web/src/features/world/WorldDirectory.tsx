import { useState } from "react";
import type { Entity, EntityType } from "@dmsp/shared";
import { Link } from "react-router-dom";
import { t } from "../../core/i18n.js";
import { RequestStatus, typeGroup, typeLabel, typeOrder } from "./controls.js";
import { EntityPortrait } from "./EntityPortrait.js";
import { worldReaderMessages as copy } from "./messages.js";
import { entitiesPath, sortedByName, useRequest, worldUrl } from "./requests.js";

interface DirectoryProps {
  campaignId: string;
  current?: string;
  revision?: number;
  table?: boolean;
  onCreate?: (type: EntityType) => void;
  onNavigate?: () => void;
}

export function WorldDirectory({ campaignId, current, revision, table, onCreate, onNavigate }: DirectoryProps) {
  const [type, setType] = useState<EntityType | "">("");
  const [search, setSearch] = useState("");
  const path = entitiesPath(campaignId);
  const term = search.trim();
  const params = new URLSearchParams();
  if (type) params.set("type", type);
  if (term) params.set("q", term);
  const locationPath = path + "?type=location";
  const listPath = params.size ? path + "?" + params : path;
  const locations = useRequest<Entity[]>(locationPath, revision, true);
  const filtered = useRequest<Entity[]>(listPath === locationPath ? null : listPath, revision, true, term ? 180 : 0);
  const list = listPath === locationPath ? locations : filtered;
  const places = new Map(locations?.data?.map(place => [place.id, place.name]));

  return <section className="world-panel world-browser" aria-label={copy.directory}>
    <header className="world-directory-heading">
      <h2>{copy.directory}</h2>
      {onCreate && <button className="world-primary" type="button" onClick={() => onCreate(type || "location")}>
        {t("world.newEntity")}
      </button>}
    </header>
    <input aria-label={t("world.search")} placeholder={t("world.search")} type="search" value={search}
      onChange={event => setSearch(event.target.value)} />
    <div className="world-row world-tabs" role="group" aria-label={t("world.filter")}>
      <button aria-pressed={type === ""} onClick={() => setType("")}>{t("world.all")}</button>
      {typeOrder.map(option => <button key={option} aria-pressed={type === option} onClick={() => setType(option)}>
        {typeGroup(option)}
      </button>)}
    </div>
    <RequestStatus result={list} empty={!list?.data?.length} />
    {!!list?.data?.length && <ul className="world-links world-entity-list">{sortedByName(list.data).map(entity => {
      const location = entity.parentId ? places.get(entity.parentId) : undefined;
      return <li key={entity.id}>
        <Link to={worldUrl(campaignId, entity.id, table)} aria-current={entity.id === current ? "page" : undefined}
          onClick={onNavigate}>
          <EntityPortrait entity={entity} thumbnail />
          <span className="world-directory-label">
            <strong>{entity.name}</strong>
            <small>{typeLabel(entity.type)}{location && " · " + location}</small>
          </span>
        </Link>
      </li>;
    })}</ul>}
    <details className="world-place-tree">
      <summary>{t("world.placeTree")}</summary>
      <RequestStatus result={locations} empty={!locations?.data?.length} />
      {!!locations?.data?.length && <PlaceTree campaignId={campaignId} places={locations.data} current={current}
        table={table} onNavigate={onNavigate} />}
    </details>
  </section>;
}

function PlaceTree({ campaignId, places, current, table, onNavigate }: {
  campaignId: string; places: Entity[]; current?: string; table?: boolean; onNavigate?: () => void;
}) {
  const ids = new Set(places.map(place => place.id));
  const groups = new Map<string | null, Entity[]>();
  for (const place of sortedByName(places)) {
    const parent = place.parentId && ids.has(place.parentId) ? place.parentId : null;
    const siblings = groups.get(parent) ?? [];
    siblings.push(place);
    groups.set(parent, siblings);
  }
  function branch(parent: string | null) {
    return <ul className="world-tree">{groups.get(parent)?.map(place => {
      const link = <Link to={worldUrl(campaignId, place.id, table)} aria-current={current === place.id ? "page" : undefined}
        onClick={onNavigate}>{place.name}</Link>;
      return <li key={place.id}>{groups.has(place.id) ? <details open>
        <summary>{link}</summary>{branch(place.id)}
      </details> : link}</li>;
    })}</ul>;
  }
  return branch(null);
}
