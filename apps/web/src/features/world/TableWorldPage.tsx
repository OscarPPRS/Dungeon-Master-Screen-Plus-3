import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ROUTES, type Campaign } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { EntityPicker } from "./EntityPicker.js";
import { TableWorldEntry } from "./TableWorldEntry.js";
import { CalendarPanel } from "../world-clock/CalendarPanel.js";
import { RequestStatus } from "./controls.js";
import { campaignKey, sortedByName, useRequest, worldUrl } from "./requests.js";
import "./world.css";

export default function TableWorldPage() {
  const { entityId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const request = useRequest<Campaign[]>(ROUTES.campaigns, 0, true);
  const campaigns = sortedByName(request?.data ?? []);
  const requested = params.get("campaign") ?? localStorage.getItem(campaignKey);
  const campaignId = (requested ? campaigns.find(campaign => campaign.id === requested) : campaigns[0])?.id;

  return <section className="world-feature world-stack">
    <h1>{t("nav.world")}</h1>
    <RequestStatus result={request} empty={!campaigns.length} />
    {!!campaigns.length && <label className="world-field">{t("campaigns.current")}
      <select value={campaignId ?? ""} onChange={event => {
        const id = event.target.value;
        if (!id) return;
        localStorage.setItem(campaignKey, id);
        navigate(worldUrl(id, undefined, true));
      }}>
        {!campaignId && <option value="">{t("campaigns.choose")}</option>}
        {campaigns.map(campaign => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
      </select>
    </label>}
    {campaignId && <>
      <CalendarPanel key={campaignId} campaignId={campaignId} />
      <div className="world-field">
        <span>{t("world.search")}</span>
        <EntityPicker campaignId={campaignId} value={entityId ?? null} label={t("world.search")}
          onChange={id => navigate(worldUrl(campaignId, id ?? undefined, true))} />
      </div>
      {entityId && <TableWorldEntry campaignId={campaignId} entityId={entityId} />}
      <Link to={"/table/map?campaign=" + encodeURIComponent(campaignId)}>{t("nav.map")}</Link>
    </>}
  </section>;
}
