import { useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { ROUTES, type CampaignMap, type EntityIndexEntry, type MapVersion, type Page } from "@dmsp/shared";
import { paths } from "../features/map/requests.js";
import { entitiesPath, entityImageUrl, useRequest, worldUrl } from "../features/world/requests.js";
import { scopedLink, useCurrentCampaign, type ShellMode } from "./campaign-scope.js";
import { ContinueRows } from "./ContinueRows.js";
import { t } from "./i18n.js";
import { EmptyState, Icon, PageHeader, Skeleton, entityIcon } from "./ui/index.js";

export type DashboardClock = { id: string; entityId: string; name: string; segments: number; filled: number };

export default function CampaignHome({ mode, offlineClocks }: { mode: ShellMode; offlineClocks?: DashboardClock[] }) {
  const scope = useCurrentCampaign();
  const { campaign, campaignId, loading } = scope;
  const table = mode === "table";
  const mapLink = scopedLink("/" + mode + "/map", scope);
  if (!campaign && !loading) return <section className="campaign-home">
    <EmptyState icon={campaignId ? "warning" : "campaigns"} titleAs="h1"
      title={t(campaignId ? "shell.campaignUnavailable" : "home.choose")}
      action={<>
        {campaignId && <Link className="ui-button ui-secondary" to={mapLink}><Icon name="map" />{t("home.openMap")}</Link>}
        {(!table || !campaignId) && <Link className="ui-button ui-primary" to="/manage/campaigns">
          <Icon name="campaigns" />{t("nav.campaigns")}</Link>}
      </>} />
  </section>;
  return <section className="campaign-home">
    <PageHeader title={campaign?.name ?? t("world.loading")} actions={campaign && !table && <>
      <Link className="ui-button ui-secondary" to={worldUrl(campaign.id) + "&new=npc"}><Icon name="plus" />{t("home.addNpcLabel")}</Link>
      <Link className="ui-button ui-secondary" to={worldUrl(campaign.id) + "&new=location"}><Icon name="plus" />{t("home.addPlaceLabel")}</Link>
    </>} />
    {campaign ? <div className="campaign-main">
      <MapCover key={campaign.id} campaignId={campaign.id} link={mapLink} />
      <div className="campaign-side">
        <ContinueRows key={"continue:" + campaign.id} campaignId={campaign.id} mode={mode} />
        <WorldDate key={"date:" + campaign.id} campaignId={campaign.id} />
        <ActiveClocks campaignId={campaign.id} table={table} offlineClocks={offlineClocks} />
        <RecentlyEdited campaignId={campaign.id} table={table} />
      </div>
    </div> : <Skeleton lines={4} />}
  </section>;
}

function WorldDate({ campaignId }: { campaignId: string }) {
  const date = useRequest<{ currentDate: string | null }>(
    ROUTES.world.replace(":campaignId", encodeURIComponent(campaignId)) + "/calendar")?.data?.currentDate;
  return date ? <section aria-labelledby="campaign-date-title">
    <h2 id="campaign-date-title">{t("home.worldDate")}</h2>
    <span>{date}</span>
  </section> : null;
}

const progress = (clock: DashboardClock) => clock.segments > 0 ? clock.filled / clock.segments : 0;

/** The clocks closest to going off. Finished ones need no attention, so they stay on their faction's page. */
function ActiveClocks({ campaignId, table, offlineClocks }: { campaignId: string; table: boolean; offlineClocks?: DashboardClock[] }) {
  const result = useRequest<Page<DashboardClock>>(
    ROUTES.world.replace(":campaignId", encodeURIComponent(campaignId)) + "/clocks?limit=20",
  );
  const clocks = (result?.data?.items ?? offlineClocks ?? []).filter(clock => clock.filled < clock.segments)
    .sort((a, b) => progress(b) - progress(a) || a.name.localeCompare(b.name)).slice(0, 4);
  if (!clocks.length) return null;
  return <section aria-labelledby="campaign-clocks-title">
    <h2 id="campaign-clocks-title">{t("home.activeClocks")}</h2>
    <ul className="ui-rows">{clocks.map(clock => <li key={clock.id}>
      <Link to={worldUrl(campaignId, clock.entityId, table)}>
        <Icon name="hourglass" />
        <span>{clock.name}</span>
        <span className="campaign-row-end">{clock.filled}/{clock.segments}</span>
        <Icon name="chevron-right" />
      </Link>
    </li>)}</ul>
  </section>;
}

function RecentlyEdited({ campaignId, table }: { campaignId: string; table: boolean }) {
  const recent = useRequest<{ recent: EntityIndexEntry[] }>(entitiesPath(campaignId) + "/overview")?.data?.recent;
  if (!recent?.length) return null;
  return <section aria-labelledby="campaign-recent-title">
    <h2 id="campaign-recent-title">{t("world.recent")}</h2>
    <ul className="ui-rows">{recent.slice(0, 5).map(entry => <li key={entry.id}>
      <Link to={worldUrl(campaignId, entry.id, table)} style={{ "--row-tone": `var(--entity-${entry.type})` } as CSSProperties}>
        <Icon name={entityIcon(entry.type)} />
        <span>{entry.name}</span>
        <Icon name="chevron-right" />
      </Link>
    </li>)}</ul>
  </section>;
}

function firstBySort<T extends { sort: number; name: string }>(items: readonly T[] | undefined) {
  return items && [...items].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))[0];
}

/** The map is the page's anchor; its space is reserved while it loads and given up if there is no map. */
function MapCover({ campaignId, link }: { campaignId: string; link: string | object }) {
  const mapPath = paths(campaignId).maps;
  const maps = useRequest<CampaignMap[]>(mapPath, 0, true);
  const map = firstBySort(maps?.data);
  const versions = useRequest<MapVersion[]>(map ? mapPath + "/" + map.id + "/versions" : null, 0, true);
  const version = firstBySort(versions?.data);
  const [failed, setFailed] = useState(false);
  const empty = failed || maps?.error || versions?.error || (maps?.data && !map) || (versions?.data && !version);
  const open = <Link className="ui-button ui-primary campaign-open-map" to={link}><Icon name="map" />{t("home.openMap")}</Link>;
  if (empty) return <div>{open}</div>;
  return <div className="campaign-cover">
    {version && <img key={version.assetId} src={entityImageUrl(campaignId, version.assetId)} alt="" decoding="async"
      onError={() => setFailed(true)} />}
    {open}
  </div>;
}
