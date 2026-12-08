import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ROUTES, type Campaign, type Entity, type EntityType, type NameCulture } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { RequestStatus, typeGroup, typeLabel, typeOrder } from "./controls.js";
import { EntityEditor } from "./EntityEditor.js";
import { NameCultures } from "./NameCultures.js";
import { CalendarPanel } from "../world-clock/CalendarPanel.js";
import { ClocksPanel } from "../world-clock/ClocksPanel.js";
import { sortedByName, campaignKey, culturesPath, entitiesPath, entityImageUrl, useRequest, worldUrl } from "./requests.js";
import "./world.css";

export default function WorldPage() {
  const [query] = useSearchParams();
  const fromUrl = query.get("campaign")?.trim();
  const campaignId = fromUrl || localStorage.getItem(campaignKey);
  const campaign = useRequest<Campaign>(campaignId ? ROUTES.campaigns + "/" + encodeURIComponent(campaignId) : null);

  useEffect(() => {
    if (fromUrl && campaign?.data?.id === fromUrl) localStorage.setItem(campaignKey, fromUrl);
  }, [fromUrl, campaign]);

  return <section className="world-feature">
    <header className="world-heading">
      <h1>{t("nav.world")}</h1>
      <div className="world-context">
        {campaign?.data && <strong>{campaign.data.name}</strong>}
        <Link to="/manage/campaigns">{t("campaigns.choose")}</Link>
      </div>
    </header>
    {campaignId ? <RequestStatus result={campaign} /> : <p>{t("world.noCampaign")}</p>}
    {campaign?.data && <CampaignWorld key={campaign.data.id} campaignId={campaign.data.id} />}
  </section>;
}

function CampaignWorld({ campaignId }: { campaignId: string }) {
  const { entityId } = useParams();
  const navigate = useNavigate();
  const [query, setQuery] = useSearchParams();
  const culturesTab = query.get("tab") === "cultures";
  const [type, setType] = useState<EntityType | "">("");
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState<EntityType | null>(null);
  const [revision, setRevision] = useState(0);
  const [cultureRevision, setCultureRevision] = useState(0);
  const path = entitiesPath(campaignId);
  const params = new URLSearchParams({ q: search.trim() });
  if (type) params.set("type", type);
  const locationPath = path + "?type=location";
  const listPath = !search.trim() && type === "location" ? locationPath : path + "?" + params;
  const list = useRequest<Entity[]>(culturesTab ? null : listPath, revision, true, search ? 180 : 0);
  const locations = useRequest<Entity[]>(culturesTab ? null : locationPath, revision, true);
  const record = useRequest<Entity>(!culturesTab && entityId && !creating ? path + "/" + encodeURIComponent(entityId) : null, revision);
  const cultureRequest = useRequest<NameCulture[]>(culturesPath(campaignId), cultureRevision, true, 0, true);
  const cultures = sortedByName(cultureRequest?.data ?? []);
  const refreshCultures = () => setCultureRevision(value => value + 1);
  const refresh = () => setRevision(value => value + 1);
  const open = (id?: string) => {
    setCreating(null);
    navigate(worldUrl(campaignId, id));
  };

  function showCultures(show: boolean) {
    const next = new URLSearchParams(query);
    if (show) next.set("tab", "cultures");
    else next.delete("tab");
    setQuery(next);
  }

  return <>
    <CalendarPanel campaignId={campaignId} />
    <div className="world-row world-tabs" role="group" aria-label={t("nav.world")}>
      <button aria-pressed={!culturesTab} onClick={() => showCultures(false)}>{t("world.entities")}</button>
      <button aria-pressed={culturesTab} onClick={() => showCultures(true)}>{t("world.cultures")}</button>
    </div>
    {culturesTab ? <>
      <RequestStatus result={cultureRequest} />
      {cultureRequest?.data && <NameCultures campaignId={campaignId} cultures={cultures} refresh={refreshCultures} />}
    </> : <div className="world-columns">
      <section className="world-panel world-browser" aria-label={t("world.entities")}>
        <button className="world-primary" type="button" onClick={() => setCreating(type || "location")}>{t("world.newEntity")}</button>
        <input aria-label={t("world.search")} placeholder={t("world.search")} type="search" value={search} onChange={event => setSearch(event.target.value)} />
        <div className="world-row world-tabs" role="group" aria-label={t("world.filter")}>
          <button aria-pressed={type === ""} onClick={() => setType("")}>{t("world.all")}</button>
          {typeOrder.map(option => <button key={option} aria-pressed={type === option} onClick={() => setType(option)}>
            {typeGroup(option)}
          </button>)}
        </div>
        <RequestStatus result={list} empty={!list?.data?.length} />
        <ul className="world-links world-entity-list">{sortedByName(list?.data ?? []).map(entity => <li key={entity.id}>
          <Link to={worldUrl(campaignId, entity.id)} aria-current={!creating && entity.id === entityId ? "page" : undefined}
            onClick={() => setCreating(null)}>
            <span className="world-entity-name">
              {entity.imageAssetId && <img className="world-thumb" alt="" loading="lazy"
                src={entityImageUrl(campaignId, entity.imageAssetId)} />}
              {entity.name}
            </span>
            <small>{typeLabel(entity.type)}</small>
          </Link>
        </li>)}</ul>
        <details open>
          <summary>{t("world.placeTree")}</summary>
          <RequestStatus result={locations} empty={!locations?.data?.length} />
          {locations?.data && <PlaceTree campaignId={campaignId} places={locations.data} current={creating ? undefined : entityId}
            onNavigate={() => setCreating(null)} />}
        </details>
      </section>
      <div className="world-detail">
        {creating ? <>
          <label className="world-field">{t("world.type")}
            <select value={creating} onChange={event => setCreating(event.target.value as EntityType)}>
              {typeOrder.map(option => <option key={option} value={option}>{typeLabel(option)}</option>)}
            </select>
          </label>
          <EntityEditor key={creating} campaignId={campaignId} type={creating} cultures={cultures}
            refreshCultures={refreshCultures} onSave={entity => { refresh(); open(entity.id); }} onCancel={() => setCreating(null)} />
        </> : entityId ? <>
          <RequestStatus result={record} />
          {record?.data && <EntityEditor key={record.data.id + ":" + record.data.version} campaignId={campaignId}
            type={record.data.type} record={record.data} cultures={cultures} refreshCultures={refreshCultures}
            onSave={refresh} onDelete={() => { refresh(); open(); }} reload={refresh} />}
          {record?.data && (record.data.type === "faction" || record.data.type === "threat") &&
            <ClocksPanel key={record.data.id} campaignId={campaignId} entityId={record.data.id} />}
        </> : <p className="world-muted">{t("world.selectEntity")}</p>}
      </div>
    </div>}
  </>;
}

function PlaceTree({ campaignId, places, current, onNavigate }: {
  campaignId: string; places: Entity[]; current: string | undefined; onNavigate: () => void;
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
      const link = <Link to={worldUrl(campaignId, place.id)} aria-current={current === place.id ? "page" : undefined}
        onClick={onNavigate}>{place.name}</Link>;
      return <li key={place.id}>{groups.has(place.id) ? <details open>
        <summary>{link}</summary>{branch(place.id)}
      </details> : link}</li>;
    })}</ul>;
  }
  return branch(null);
}
