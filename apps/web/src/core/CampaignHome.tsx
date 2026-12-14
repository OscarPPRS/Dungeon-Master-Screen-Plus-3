import { useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { ROUTES, type CampaignMap, type Entity, type MapVersion, type Page } from "@dmsp/shared";
import { paths } from "../features/map/requests.js";
import { entitiesPath, entityImageUrl, useRequest, worldUrl } from "../features/world/requests.js";
import { scopedLink, useCurrentCampaign, type ShellMode } from "./campaign-scope.js";
import { t, type MessageKey } from "./i18n.js";
import { Badge, Card, CardGrid, EmptyState, Icon, Skeleton, entityIcon, type IconName } from "./ui/index.js";

export type DashboardClock = { id: string; entityId: string; name: string; segments: number; filled: number };

const links: Record<ShellMode, Array<[string, MessageKey, MessageKey, IconName]>> = {
  manage: [
    ["world", "nav.world", "home.world", "world"],
    ["sessions", "nav.sessions", "home.sessions", "sessions"],
    ["reference", "nav.reference", "home.reference", "reference"],
  ],
  table: [
    ["combat", "nav.combat", "home.combat", "combat"],
    ["notes", "nav.notes", "home.notes", "notes"],
    ["reference", "nav.reference", "home.reference", "reference"],
  ],
};

export default function CampaignHome({ mode, offlineClocks }: { mode: ShellMode; offlineClocks?: DashboardClock[] }) {
  const scope = useCurrentCampaign();
  const { campaign, campaignId, loading } = scope;
  const table = mode === "table";
  const mapLink = scopedLink("/" + mode + "/map", scope);
  const overview = useRequest<Overview>(campaign ? entitiesPath(campaign.id) + "/overview" : null)?.data;
  const campaignsLink = <Link className="ui-button ui-primary campaign-action" to="/manage/campaigns">
    <Icon name="campaigns" />{t("nav.campaigns")}
  </Link>;
  if (!campaign && !loading) return <section className="campaign-home">
    <EmptyState icon={campaignId ? "warning" : "campaigns"} titleAs="h1" title={t(table ? "mode.table" : "mode.manage")}
      action={<>
        {campaignId && <Link className="ui-button ui-secondary campaign-action" to={mapLink}><Icon name="map" />{t("home.openMap")}</Link>}
        {(!table || !campaignId) && campaignsLink}
      </>}>
      <p>{t(campaignId ? "shell.campaignUnavailable" : "home.choose")}</p>
    </EmptyState>
  </section>;
  return <section className="campaign-home">
    <div className="campaign-hero">
      <div className="campaign-hero-copy">
        <p className="ui-eyebrow">{t(table ? "mode.table" : "mode.manage")}</p>
        <h1>{campaign?.name ?? t("app.title")}</h1>
        {campaign?.description && <p className="campaign-description">{campaign.description}</p>}
        {!campaign && <div role="status" className="campaign-loading">
          <span className="sr-only">{t("world.loading")}</span><Skeleton lines={2} />
        </div>}
        {campaign && <CampaignFacts key={campaign.id} campaignId={campaign.id} overview={overview} />}
        {campaignId && <div className="campaign-actions">
          <Link className="ui-button ui-primary campaign-action" to={mapLink}><Icon name="map" />{t("home.openMap")}</Link>
          {!table && campaign && <div className="campaign-quick-add" role="group" aria-label={t("home.quickAdd")}>
            <Link className="ui-button ui-secondary campaign-action" to={worldUrl(campaign.id) + "&new=npc"}
              aria-label={t("home.addNpcLabel")}><Icon name="plus" />{t("world.type.npc")}</Link>
            <Link className="ui-button ui-secondary campaign-action" to={worldUrl(campaign.id) + "&new=location"}
              aria-label={t("home.addPlaceLabel")}><Icon name="plus" />{t("home.addPlace")}</Link>
          </div>}
        </div>}
      </div>
      {campaign && <MapCover key={campaign.id} campaignId={campaign.id} />}
    </div>
    <CardGrid className="campaign-home-links" min="15rem">
      {links[mode].map(([path, label, detail, icon], index) => <Card key={path} interactive icon={icon} headingLevel={2}
        style={{ "--i": index } as CSSProperties}
        title={<Link className="ui-card-link" to={scopedLink("/" + mode + "/" + path, scope)}>{t(label)}</Link>}>
        <p>{t(detail)}</p>
      </Card>)}
    </CardGrid>
    {campaign && <ActiveClocks campaignId={campaign.id} table={table} offlineClocks={offlineClocks} />}
    {campaign && overview && <RecentlyEdited campaignId={campaign.id} recent={overview.recent} table={table} />}
  </section>;
}

type Overview = { count: number; recent: Entity[] };

function ActiveClocks({ campaignId, table, offlineClocks }: { campaignId: string; table: boolean; offlineClocks?: DashboardClock[] }) {
  const result = useRequest<Page<DashboardClock>>(
    ROUTES.world.replace(":campaignId", encodeURIComponent(campaignId)) + "/clocks?limit=20",
  );
  const raw = result?.data?.items ?? offlineClocks ?? [];
  if (!raw.length) return null;
  const clocks = [...raw]
    .sort((a, b) => {
      const aDone = a.filled >= a.segments ? 1 : 0;
      const bDone = b.filled >= b.segments ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      const aRatio = a.segments > 0 ? a.filled / a.segments : 0;
      const bRatio = b.segments > 0 ? b.filled / b.segments : 0;
      return bRatio - aRatio || a.name.localeCompare(b.name);
    })
    .slice(0, 8);
  return <section className="campaign-clocks" aria-labelledby="campaign-clocks-title">
    <h2 id="campaign-clocks-title"><Icon name="hourglass" />{t("home.activeClocks")}</h2>
    <CardGrid as="ul" min="15rem">
      {clocks.map((clock, index) => {
        const pct = clock.segments > 0 ? Math.min(100, Math.round((clock.filled / clock.segments) * 100)) : 0;
        const done = clock.filled >= clock.segments;
        const high = !done && pct >= 75;
        return <Card as="li" key={clock.id} interactive entity="faction" icon="hourglass"
          style={{ "--i": index } as CSSProperties}
          title={<Link className="ui-card-link" to={worldUrl(campaignId, clock.entityId, table)}>{clock.name}</Link>}>
          <div className="campaign-clock-bar" role="progressbar" aria-label={clock.name}
            aria-valuemin={0} aria-valuemax={clock.segments} aria-valuenow={clock.filled}>
            <span className={`campaign-clock-fill${done ? " is-done" : high ? " is-high" : ""}`}
              style={{ width: `${pct}%` }} />
          </div>
          <div className="campaign-clock-row">
            <span>{clock.filled} / {clock.segments}</span>
            {done && <Badge tone="ok" icon="check">{t("clock.complete")}</Badge>}
          </div>
        </Card>;
      })}
    </CardGrid>
  </section>;
}

function CampaignFacts({ campaignId, overview }: { campaignId: string; overview?: Overview }) {
  const calendar = useRequest<{ currentDate: string | null }>(
    ROUTES.world.replace(":campaignId", encodeURIComponent(campaignId)) + "/calendar");
  const date = calendar?.data?.currentDate;
  if (!date && !overview) return null;
  return <div className="campaign-facts">
    {date && <Badge icon="calendar" className="anim-pop">{date}</Badge>}
    {overview && <Badge icon="world">{t("campaigns.entryCount").replace("{number}", String(overview.count))}</Badge>}
  </div>;
}

function RecentlyEdited({ campaignId, recent, table }: { campaignId: string; recent: Entity[]; table: boolean }) {
  if (!recent.length) return null;
  return <section className="campaign-recent" aria-labelledby="campaign-recent-title">
    <h2 id="campaign-recent-title">{t("world.recent")}</h2>
    <CardGrid as="ul" min="12rem">{recent.slice(0, 6).map((entry, index) => <Card as="li" key={entry.id}
      interactive entity={entry.type} icon={entityIcon(entry.type)} style={{ "--i": index } as CSSProperties}
      meta={t(("world.type." + entry.type) as MessageKey)}
      title={<Link className="ui-card-link" to={worldUrl(campaignId, entry.id, table)}>{entry.name}</Link>} />)}
    </CardGrid>
  </section>;
}

function firstBySort<T extends { sort: number; name: string }>(items: readonly T[] | undefined) {
  return items && [...items].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))[0];
}

function MapCover({ campaignId }: { campaignId: string }) {
  const mapPath = paths(campaignId).maps;
  const map = firstBySort(useRequest<CampaignMap[]>(mapPath, 0, true)?.data);
  const version = firstBySort(useRequest<MapVersion[]>(map ? mapPath + "/" + map.id + "/versions" : null, 0, true)?.data);
  return version && map ? <CoverImage key={version.assetId}
    src={entityImageUrl(campaignId, version.assetId)} title={map.name} /> : null;
}

function CoverImage({ src, title }: { src: string; title: string }) {
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  if (state === "failed") return null;
  return <figure className="campaign-cover" hidden={state !== "ready"}>
    <img src={src} alt="" decoding="async" onLoad={() => setState("ready")} onError={() => setState("failed")} />
    <figcaption><Icon name="map" />{title}</figcaption>
  </figure>;
}
