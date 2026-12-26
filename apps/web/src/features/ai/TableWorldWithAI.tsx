import { Link, useParams, useSearchParams } from "react-router-dom";
import { t } from "../../core/i18n.js";
import TableWorldPage from "../world/TableWorldPage.js";
import { campaignKey } from "../world/requests.js";
import { Icon } from "../../core/ui/index.js";
import "./prompts.css";

export default function TableWorldWithAI() {
  const { entityId } = useParams();
  const [params] = useSearchParams();
  const campaign = params.get("campaign") ?? localStorage.getItem(campaignKey);
  const query = new URLSearchParams(params);
  if (entityId) query.set("entity", entityId);
  if (campaign) query.set("campaign", campaign);
  return <TableWorldPage entryAction={<Link className="ui-button ui-secondary" to={"/table/ai?" + query}>
    <Icon name="ai" />{t("ai.ask")}
  </Link>} />;
}
