import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ROUTES, newSyncFields, type Campaign } from "@dmsp/shared";
import { Badge, Button, Card, Icon, CardGrid, PageHeader, useConfirm } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";
import { Field, MutationError, RequestStatus, useMutation } from "./controls.js";
import { entitiesPath, sortedByName, campaignKey, campaignsChanged, remove, save, useRequest, worldUrl } from "./requests.js";
import { worldClockPath } from "../world-clock/History.js";
import "./world.css";

export default function CampaignsPage() {
  const [query, setQuery] = useSearchParams();
  const fromUrl = query.get("campaign")?.trim();
  const [current, setCurrent] = useState(() => fromUrl || localStorage.getItem(campaignKey));
  const [revision, setRevision] = useState(0);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const request = useRequest<Campaign[]>(ROUTES.campaigns, revision, true);
  const mutation = useMutation();
  const campaigns = request?.data;
  const active = campaigns?.find(campaign => campaign.id === current);

  useEffect(() => {
    if (fromUrl && campaigns?.some(campaign => campaign.id === fromUrl)) {
      localStorage.setItem(campaignKey, fromUrl);
      setCurrent(fromUrl);
    }
  }, [fromUrl, campaigns]);

  function select(id: string | null) {
    if (id) localStorage.setItem(campaignKey, id);
    else localStorage.removeItem(campaignKey);
    setCurrent(id);
    window.dispatchEvent(new Event(campaignsChanged));
    setQuery(previous => {
      const updated = new URLSearchParams(previous);
      updated.delete("campaign");
      return updated;
    }, { replace: true });
  }
  const refresh = () => {
    setRevision(previous => previous + 1);
    window.dispatchEvent(new Event(campaignsChanged));
  };

  return <section className="world-feature">
    <PageHeader title={t("nav.campaigns")} icon="campaigns" />
    <form className="world-panel world-row" onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      void mutation.run(async () => {
        await save<Campaign>(ROUTES.campaigns, { ...newSyncFields(), name: name.trim(), description: description.trim() });
        setName("");
        setDescription("");
        refresh();
      });
    }}>
      <Field name="name"><input required value={name} onChange={event => setName(event.target.value)} /></Field>
      <label className="world-field">{t("campaigns.description")}<textarea rows={2} value={description}
        onChange={event => setDescription(event.target.value)} /></label>
      <Button type="submit" variant="primary" disabled={mutation.busy || !name.trim()}>{t("campaigns.create")}</Button>
      <MutationError error={mutation.error} />
    </form>
    <RequestStatus result={request} empty={!campaigns?.length} />
    <CardGrid as="ul">{sortedByName(campaigns ?? []).map(campaign =>
      <CampaignRow key={campaign.id + ":" + campaign.version} {...{ campaign, select, refresh }} active={active?.id === campaign.id} />
    )}</CardGrid>
  </section>;
}

function CampaignRow({ campaign, select, refresh, active }: {
  campaign: Campaign; select: (id: string | null) => void; refresh: () => void; active: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(campaign.name);
  const [description, setDescription] = useState(campaign.description ?? "");
  const [dialog, confirm] = useConfirm();
  const mutation = useMutation();
  const path = ROUTES.campaigns + "/" + campaign.id;
  const overview = useRequest<{ count: number }>(entitiesPath(campaign.id) + "/overview");
  const calendar = useRequest<{ currentDate: string | null }>(worldClockPath(campaign.id) + "/calendar");
  return <Card as="li" className="world-campaign-card" selected={active} title={campaign.name} icon="campaigns"
    meta={<>
      {calendar?.data?.currentDate && <Badge icon="calendar">{calendar.data.currentDate}</Badge>}
      {overview?.data && <Badge icon="world">{t("campaigns.entryCount").replace("{number}", String(overview.data.count))}</Badge>}
    </>}>
    {dialog}
    {active && <Badge tone="accent">{t("campaigns.current")}</Badge>}
    {!editing && campaign.description && <p>{campaign.description}</p>}
    {editing ? <form className="world-row" onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      void mutation.run(async () => {
        await save(path, { ...campaign, name: name.trim(), description: description.trim() }, true);
        refresh();
      });
    }}>
      <Field name="name"><input autoFocus required value={name} onChange={event => setName(event.target.value)} /></Field>
      <label className="world-field">{t("campaigns.description")}<textarea rows={3} value={description}
        onChange={event => setDescription(event.target.value)} /></label>
      <Button type="submit" variant="primary" disabled={mutation.busy || !name.trim()}>{t("world.save")}</Button>
      <Button disabled={mutation.busy} onClick={() => { setEditing(false); setName(campaign.name); setDescription(campaign.description ?? ""); }}>{t("world.cancel")}</Button>
    </form> : <div className="world-heading">
      <div className="world-row">
        <Link className="ui-button ui-primary" to={worldUrl(campaign.id)}>{t("campaigns.openWorld")}</Link>
        {!active && <Button disabled={mutation.busy} onClick={() => select(campaign.id)}>{t("campaigns.select")}</Button>}
        <details className="world-overflow world-campaign-actions"><summary aria-label={t("world.actions")}><Icon name="more" /></summary>
        <div className="world-panel world-editor-overflow">
        <Button variant="ghost" icon="edit" disabled={mutation.busy} onClick={() => setEditing(true)}>{t("campaigns.rename")}</Button>
        <Button variant="ghost" icon="delete" disabled={mutation.busy} onClick={async () => {
          if (!await confirm({ title: t("campaigns.confirmDelete"), message: campaign.name, tone: "danger", confirmLabel: t("campaigns.delete") })) return;
          void mutation.run(async () => {
            await remove(path, campaign.version);
            if (localStorage.getItem(campaignKey) === campaign.id) select(null);
            refresh();
          });
        }}>{t("campaigns.delete")}</Button>
        </div>
        </details>
      </div>
    </div>}
    <MutationError error={mutation.error} reload={refresh} />
  </Card>;
}
