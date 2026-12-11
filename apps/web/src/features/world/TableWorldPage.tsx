import { Link, useParams, useSearchParams } from "react-router-dom";
import { ROUTES, type Campaign } from "@dmsp/shared";
import { Icon, PageHeader } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";
import { RecentEntries } from "./RecentEntries.js";
import { WorldDirectory } from "./WorldDirectory.js";
import { TableWorldEntry } from "./TableWorldEntry.js";
import { CalendarPanel } from "../world-clock/CalendarPanel.js";
import { RequestStatus } from "./controls.js";
import { campaignKey, sortedByName, useRequest } from "./requests.js";
import "./world.css";

export default function TableWorldPage() {
  const { entityId } = useParams();
  const [params] = useSearchParams();
  const request = useRequest<Campaign[]>(ROUTES.campaigns, 0, true);
  const campaigns = sortedByName(request?.data ?? []);
  const requested = params.get("campaign") ?? localStorage.getItem(campaignKey);
  const campaignId = (requested ? campaigns.find(campaign => campaign.id === requested) : campaigns[0])?.id;

  return <section className="world-feature world-stack world-table">
    <PageHeader title={t("nav.world")} icon="world" className="world-table-header"
      actions={campaignId && <>
        <Link className="ui-button ui-secondary" to={"/table/tree?campaign=" + encodeURIComponent(campaignId)}>
          <Icon name="outline" />{t("nav.tree")}
        </Link>
        <CalendarPanel key={campaignId} campaignId={campaignId} compact table />
      </>}
      back={campaignId && <Link className="ui-button ui-ghost" to={"/table/map?campaign=" + encodeURIComponent(campaignId)}>{t("nav.map")}</Link>} />
    <RequestStatus result={request} empty={!campaigns.length} />
    {campaignId && <div className="world-columns">
      <WorldDirectory key={campaignId} campaignId={campaignId} current={entityId} table />
      <div className="world-detail">
        {entityId ? <TableWorldEntry campaignId={campaignId} entityId={entityId} />
          : <RecentEntries campaignId={campaignId} table />}
      </div>
    </div>}
  </section>;
}
