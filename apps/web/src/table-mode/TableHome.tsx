import { Link } from "react-router-dom";
import CampaignHome, { type DashboardClock } from "../core/CampaignHome.js";
import { scopedLink, useCurrentCampaign } from "../core/campaign-scope.js";
import { t } from "../core/i18n.js";
import { EmptyState, Icon, Mark, PageHeader } from "../core/ui/index.js";
import { campaignKey } from "../features/world/requests.js";
import { useSavedCampaign } from "./campaign-data.js";

export default function TableHome() {
  const { campaign, campaignId, campaigns, loading, failed } = useCurrentCampaign();
  const cached = useSavedCampaign(campaignId);
  // Without the server, only what this device has saved can be opened.
  if (failed && !loading && !campaign) return <section className="campaign-home">
    {!campaigns.length ? <EmptyState icon="warning" titleAs="h1" title={t("tableOffline.noneSaved")} /> : <>
      <PageHeader title={t("tableOffline.saved")} />
      <ul className="ui-rows">{campaigns.map(entry => <li key={entry.id}>
        <Link to={scopedLink("/table/home", { campaignId: entry.id, sessionId: null })}
          onClick={() => localStorage.setItem(campaignKey, entry.id)}>
          <Mark icon="campaigns" /><span>{entry.name}</span><Icon name="chevron-right" />
        </Link>
      </li>)}</ul>
    </>}
  </section>;
  const offlineClocks = Object.values(cached?.records ?? {})
    .filter(item => item.table === "world_clocks" && !item.record.deletedAt)
    .map(item => item.record as unknown as DashboardClock);
  return <CampaignHome mode="table" offlineClocks={offlineClocks} />;
}
