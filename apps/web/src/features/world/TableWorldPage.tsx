import type { ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useCurrentCampaign } from "../../core/campaign-scope.js";
import { Icon, PageHeader } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";
import { RecentEntries } from "./RecentEntries.js";
import { WorldDirectory } from "./WorldDirectory.js";
import { TableWorldEntry } from "./TableWorldEntry.js";
import { CalendarPanel } from "../world-clock/CalendarPanel.js";
import { RequestStatus } from "./controls.js";
import { campaignKey } from "./requests.js";
import "./world.css";

/** `entryAction` goes beside the open entry's title. */
export default function TableWorldPage({ entryAction }: { entryAction?: ReactNode }) {
  const { entityId } = useParams();
  const [params] = useSearchParams();
  const { campaigns, loading, failed } = useCurrentCampaign();
  const requested = params.get("campaign") ?? localStorage.getItem(campaignKey);
  const campaignId = (requested ? campaigns.find(campaign => campaign.id === requested) : campaigns[0])?.id;

  return <section className="world-feature">
    <PageHeader title={t("nav.world")} 
      actions={campaignId && <>
        <Link className="ui-button ui-ghost" to={"/table/map?campaign=" + encodeURIComponent(campaignId)}><Icon name="map" />{t("nav.map")}</Link>
        <Link className="ui-button ui-ghost" to={"/table/tree?campaign=" + encodeURIComponent(campaignId)}>
          <Icon name="outline" />{t("nav.tree")}
        </Link>
        {!failed && <CalendarPanel key={campaignId} campaignId={campaignId} compact table />}
      </>} />
    <RequestStatus result={loading ? undefined : { error: failed && !campaigns.length ? t("world.error") : undefined }} empty={!campaigns.length} />
    {campaignId && <div className="world-columns">
      <WorldDirectory key={campaignId} campaignId={campaignId} current={entityId} table />
      <div className="world-detail">
        {entityId ? <TableWorldEntry campaignId={campaignId} entityId={entityId} action={entryAction} />
          : <RecentEntries campaignId={campaignId} table />}
      </div>
    </div>}
  </section>;
}
