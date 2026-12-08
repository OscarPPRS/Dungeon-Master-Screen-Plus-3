import { useState } from "react";
import { Link } from "react-router-dom";
import type { CampaignMap, MapVersion } from "@dmsp/shared";
import { paths } from "../features/map/requests.js";
import { entityImageUrl, useRequest } from "../features/world/requests.js";
import { scopedLink, useCurrentCampaign, type ShellMode } from "./campaign-scope.js";
import { t, type MessageKey } from "./i18n.js";

const links: Record<ShellMode, Array<[string, MessageKey, MessageKey]>> = {
  manage: [
    ["world", "nav.world", "home.world"],
    ["sessions", "nav.sessions", "home.sessions"],
    ["reference", "nav.reference", "home.reference"],
  ],
  table: [
    ["combat", "nav.combat", "home.combat"],
    ["notes", "nav.notes", "home.notes"],
    ["reference", "nav.reference", "home.reference"],
  ],
};

export default function CampaignHome({ mode }: { mode: ShellMode }) {
  const scope = useCurrentCampaign();
  const { campaign, campaignId, loading } = scope;
  const table = mode === "table";
  const mapLink = scopedLink("/" + mode + "/map", scope);
  return <section className="campaign-home">
    <div className="campaign-hero">
      <div className="campaign-hero-copy">
        <p className="campaign-eyebrow">{t(table ? "mode.table" : "mode.manage")}</p>
        <h1>{campaign?.name ?? t("app.title")}</h1>
        {campaign?.description && <p className="campaign-description">{campaign.description}</p>}
        {!campaign && <p>{t(loading ? "world.loading" : campaignId ? "shell.campaignUnavailable" : "home.choose")}</p>}
        {campaignId && <Link className="campaign-action" to={mapLink}>{t("home.openMap")}</Link>}
        {!table && !campaign && <Link className="campaign-action" to="/manage/campaigns">{t("nav.campaigns")}</Link>}
        {table && !campaignId && <Link className="campaign-action" to="/manage/campaigns">{t("nav.campaigns")}</Link>}
      </div>
      {campaign && <MapCover key={campaign.id} campaignId={campaign.id} />}
    </div>
    <div className="campaign-home-links">
      {links[mode].map(([path, label, detail]) => <Link key={path} to={scopedLink("/" + mode + "/" + path, scope)}>
        <h2>{t(label)}</h2>
        <p>{t(detail)}</p>
      </Link>)}
    </div>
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
    <figcaption>{title}</figcaption>
  </figure>;
}
