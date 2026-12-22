import { useSearchParams } from "react-router-dom";
import CampaignHome, { type DashboardClock } from "../core/CampaignHome.js";
import { campaignKey } from "../features/world/requests.js";
import { useSavedCampaign } from "./campaign-data.js";

export default function TableHome() {
  const [query] = useSearchParams();
  const campaignId = query.get("campaign") ?? localStorage.getItem(campaignKey);
  const cached = useSavedCampaign(campaignId);
  const offlineClocks = Object.values(cached?.records ?? {})
    .filter(item => item.table === "world_clocks" && !item.record.deletedAt)
    .map(item => item.record as unknown as DashboardClock);
  return <CampaignHome mode="table" offlineClocks={offlineClocks} />;
}
