import { useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import type { CampaignMap, MapVersion } from "@dmsp/shared";
import { paths } from "../features/map/requests.js";
import { entityImageUrl, useRequest } from "../features/world/requests.js";
import { scopedLink, useCurrentCampaign, type ShellMode } from "./campaign-scope.js";
import { t, type MessageKey } from "./i18n.js";
import { Card, CardGrid, EmptyState, Icon, Skeleton, type IconName } from "./ui/index.js";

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

export default function CampaignHome({ mode }: { mode: ShellMode }) {
  const scope = useCurrentCampaign();
  const { campaign, campaignId, loading } = scope;
  const table = mode === "table";
  const mapLink = scopedLink("/" + mode + "/map", scope);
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
        {campaignId && <div className="campaign-actions">
          <Link className="ui-button ui-primary campaign-action" to={mapLink}><Icon name="map" />{t("home.openMap")}</Link>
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
