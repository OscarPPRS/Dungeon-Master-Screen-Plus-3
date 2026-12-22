import { Link } from "react-router-dom";
import { ROUTES } from "@dmsp/shared";
import type { Encounter } from "../features/combat/model.js";
import type { SessionSummary } from "../features/sessions/SessionsPage.js";
import { useRequest } from "../features/world/requests.js";
import { useLiveRecords } from "../sync/use-live.js";
import { useSavedCampaign } from "../table-mode/campaign-data.js";
import { scopedLink, type ShellMode } from "./campaign-scope.js";
import { t } from "./i18n.js";
import { Icon } from "./ui/index.js";

const newest = <T extends { updatedAt: string },>(rows: T[]) =>
  [...rows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];

/** What the DM is most likely to open next: the fight in progress and the session marked ready. Works offline. */
export function ContinueRows({ campaignId, mode }: { campaignId: string; mode: ShellMode }) {
  const fights = useRequest<Encounter[]>(ROUTES.combats.replace(":campaignId", campaignId), 0, true);
  const notes = useRequest<SessionSummary[]>(ROUTES.sessions.replace(":campaignId", campaignId), 0, true);
  const live = useLiveRecords<Encounter>(campaignId, "combats", fights?.data);
  const cached = useSavedCampaign(campaignId);
  const offline = Object.values(cached?.records ?? {}).filter(item => item.table === "sessions" && !item.record.deletedAt)
    .map(item => item.record as unknown as SessionSummary);
  const combat = newest(Object.values(live.records).filter(row => !row.deletedAt && row.round > 0 && !row.finished));
  const session = newest((notes?.data ?? offline).filter(row => row.status === "ready"));
  if (!combat && !session) return null;
  return <section aria-labelledby="campaign-continue-title">
    <h2 id="campaign-continue-title">{t("home.continue")}</h2>
    <ul className="ui-rows">
      {combat && <li><Link to={scopedLink("/" + mode + "/combat", { campaignId, sessionId: null }, { encounter: combat.id })}>
        <Icon name="combat" />
        <span>{t("table.resumeCombat").replace("{name}", combat.name).replace("{round}", String(combat.round))}</span>
        <Icon name="chevron-right" />
      </Link></li>}
      {session && <li><Link to={scopedLink(mode === "table" ? "/table/notes" : "/manage/sessions", { campaignId, sessionId: session.id })}>
        <Icon name="sessions" />
        <span>{t("table.tonightSession").replace("{name}", session.name)}</span>
        <Icon name="chevron-right" />
      </Link></li>}
    </ul>
  </section>;
}
