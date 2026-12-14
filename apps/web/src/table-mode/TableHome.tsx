import { Link, useSearchParams } from "react-router-dom";
import { ROUTES } from "@dmsp/shared";
import CampaignHome, { type DashboardClock } from "../core/CampaignHome.js";
import { t } from "../core/i18n.js";
import { Card, CardGrid } from "../core/ui/index.js";
import type { Encounter } from "../features/combat/model.js";
import type { Session } from "../features/sessions/SessionsPage.js";
import { campaignKey, useRequest } from "../features/world/requests.js";
import { useLiveRecords } from "../sync/use-live.js";
import { useSavedCampaign } from "./campaign-data.js";

export default function TableHome() {
  const [query] = useSearchParams();
  const campaignId = query.get("campaign") ?? localStorage.getItem(campaignKey);
  const cached = useSavedCampaign(campaignId);
  const offlineClocks = Object.values(cached?.records ?? {})
    .filter(item => item.table === "world_clocks" && !item.record.deletedAt)
    .map(item => item.record as unknown as DashboardClock);
  return <>
    {campaignId && <ResumeCards key={campaignId} campaignId={campaignId} />}
    <CampaignHome mode="table" offlineClocks={offlineClocks} />
  </>;
}

function ResumeCards({ campaignId }: { campaignId: string }) {
  const fights = useRequest<Encounter[]>(ROUTES.combats.replace(":campaignId", campaignId), 0, true);
  const notes = useRequest<Session[]>(ROUTES.sessions.replace(":campaignId", campaignId), 0, true);
  const live = useLiveRecords<Encounter>(campaignId, "combats", fights?.data);
  const cached = useSavedCampaign(campaignId);
  const newest = <T extends { updatedAt: string },>(rows: T[]) => rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const combat = newest(Object.values(live.records).filter(row => row.round > 0 && !row.finished));
  const offline = Object.values(cached?.records ?? {}).filter(item => item.table === "sessions" && !item.record.deletedAt)
    .map(item => item.record as unknown as Session);
  const session = newest((notes?.data ?? offline).filter(row => row.status === "ready"));
  if (!combat && !session) return null;
  return <CardGrid>
    {combat && <Card interactive icon="combat" title={<Link className="ui-card-link" to={"/table/combat?" + new URLSearchParams({ campaign: campaignId, encounter: combat.id })}>
      {t("table.resumeCombat").replace("{name}", combat.name).replace("{round}", String(combat.round))}
    </Link>} />}
    {session && <Card interactive icon="sessions" title={<Link className="ui-card-link" to={"/table/notes?" + new URLSearchParams({ campaign: campaignId, session: session.id })}>
      {t("table.tonightSession").replace("{name}", session.name)}
    </Link>} />}
  </CardGrid>;
}
