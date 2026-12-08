import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ROUTES, newSyncFields, type Campaign } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { Field, MutationError, RequestStatus, useMutation } from "./controls.js";
import { sortedByName, campaignKey, campaignsChanged, remove, save, useRequest, worldUrl } from "./requests.js";
import "./world.css";

export default function CampaignsPage() {
  const [query, setQuery] = useSearchParams();
  const fromUrl = query.get("campaign")?.trim();
  const [current, setCurrent] = useState(() => fromUrl || localStorage.getItem(campaignKey));
  const [revision, setRevision] = useState(0);
  const [name, setName] = useState("");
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
    <header className="world-heading">
      <h1>{t("nav.campaigns")}</h1>
      <div className="world-context">
        <small>{t("campaigns.current")}</small>
        {active ? <Link to={worldUrl(active.id)}>{active.name}</Link> : <strong>{t("world.none")}</strong>}
      </div>
    </header>
    <form className="world-panel world-row" onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      void mutation.run(async () => {
        await save<Campaign>(ROUTES.campaigns, { ...newSyncFields(), name: name.trim() });
        setName("");
        refresh();
      });
    }}>
      <Field name="name"><input required value={name} onChange={event => setName(event.target.value)} /></Field>
      <button disabled={mutation.busy || !name.trim()}>{t("campaigns.create")}</button>
      <MutationError error={mutation.error} />
    </form>
    <RequestStatus result={request} empty={!campaigns?.length} />
    <ul className="world-campaign-list">{sortedByName(campaigns ?? []).map(campaign =>
      <CampaignRow key={campaign.id + ":" + campaign.version} {...{ campaign, select, refresh }} active={active?.id === campaign.id} />
    )}</ul>
  </section>;
}

function CampaignRow({ campaign, select, refresh, active }: {
  campaign: Campaign; select: (id: string | null) => void; refresh: () => void; active: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(campaign.name);
  const mutation = useMutation();
  const path = ROUTES.campaigns + "/" + campaign.id;
  return <li className="world-panel">
    {editing ? <form className="world-row" onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      void mutation.run(async () => {
        await save(path, { ...campaign, name: name.trim() }, true);
        refresh();
      });
    }}>
      <Field name="name"><input autoFocus required value={name} onChange={event => setName(event.target.value)} /></Field>
      <button disabled={mutation.busy || !name.trim()}>{t("world.save")}</button>
      <button type="button" disabled={mutation.busy} onClick={() => { setEditing(false); setName(campaign.name); }}>{t("world.cancel")}</button>
    </form> : <div className="world-heading">
      <strong>{campaign.name}</strong>
      <div className="world-row">
        {active ? <Link to={worldUrl(campaign.id)}>{t("campaigns.openWorld")}</Link>
          : <button disabled={mutation.busy} onClick={() => select(campaign.id)}>{t("campaigns.select")}</button>}
        <button disabled={mutation.busy} onClick={() => setEditing(true)}>{t("campaigns.rename")}</button>
        <button disabled={mutation.busy} onClick={() => {
          if (!window.confirm(t("campaigns.confirmDelete") + "\n\n" + campaign.name)) return;
          void mutation.run(async () => {
            await remove(path, campaign.version);
            if (localStorage.getItem(campaignKey) === campaign.id) select(null);
            refresh();
          });
        }}>{t("campaigns.delete")}</button>
      </div>
    </div>}
    <MutationError error={mutation.error} reload={refresh} />
  </li>;
}
