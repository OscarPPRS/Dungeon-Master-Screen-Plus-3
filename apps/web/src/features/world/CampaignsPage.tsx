import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ROUTES, mentionLabels, newSyncFields, type Campaign } from "@dmsp/shared";
import { useCurrentCampaign } from "../../core/campaign-scope.js";
import { Button, Card, Icon, CardGrid, PageHeader, useConfirm, useToast } from "../../core/ui/index.js";
import { api } from "../../core/api.js";
import { t } from "../../core/i18n.js";
import { Field, MutationError, RequestStatus, useMutation } from "./controls.js";
import { sortedByName, campaignKey, campaignsChanged, remove, save, worldUrl } from "./requests.js";
import "./world.css";

export default function CampaignsPage() {
  const [query, setQuery] = useSearchParams();
  const fromUrl = query.get("campaign")?.trim();
  const [current, setCurrent] = useState(() => fromUrl || localStorage.getItem(campaignKey));
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const { request } = useCurrentCampaign();
  const mutation = useMutation();
  const campaigns = request?.data;
  const active = campaigns?.find(campaign => campaign.id === current);

  useEffect(() => {
    if (fromUrl && campaigns?.some(campaign => campaign.id === fromUrl)) {
      localStorage.setItem(campaignKey, fromUrl);
      setCurrent(fromUrl);
    }
  }, [fromUrl, campaigns]);

  function forget() {
    localStorage.removeItem(campaignKey);
    setCurrent(null);
    window.dispatchEvent(new Event(campaignsChanged));
    setQuery(previous => {
      const updated = new URLSearchParams(previous);
      updated.delete("campaign");
      return updated;
    }, { replace: true });
  }
  const refresh = () => window.dispatchEvent(new Event(campaignsChanged));

  return <section className="world-feature">
    <PageHeader title={t("nav.campaigns")} actions={!!campaigns?.length && !creating &&
      <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>{t("campaigns.create")}</Button>} />
    {campaigns && (creating || !campaigns.length) && <form className="world-panel world-row" onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      void mutation.run(async () => {
        await save<Campaign>(ROUTES.campaigns, { ...newSyncFields(), name: name.trim(), description: description.trim() });
        setName("");
        setDescription("");
        setCreating(false);
        refresh();
      });
    }}>
      <Field name="name"><input autoFocus required value={name} onChange={event => setName(event.target.value)} /></Field>
      <label className="world-field">{t("campaigns.description")}<textarea rows={2} value={description}
        onChange={event => setDescription(event.target.value)} /></label>
      <Button type="submit" variant="primary" disabled={mutation.busy || !name.trim()}>{t("campaigns.create")}</Button>
      {!!campaigns.length && <Button onClick={() => setCreating(false)}>{t("world.cancel")}</Button>}
      <MutationError error={mutation.error} />
    </form>}
    <RequestStatus result={request} />
    <CardGrid as="ul">{sortedByName(campaigns ?? []).map(campaign =>
      <CampaignRow key={campaign.id + ":" + campaign.version} {...{ campaign, forget, refresh }} active={active?.id === campaign.id} />
    )}</CardGrid>
  </section>;
}

/** The description as plain text: a card shows its first lines, not Markdown or link targets. */
function excerpt(description: string) {
  return mentionLabels(description).replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^#+\s*/gm, "").trim();
}

/** Every record of the campaign as JSON, exactly as the server stores it. Images are not included. */
async function downloadBackup(campaign: Campaign) {
  const { items } = await api<{ items: unknown[] }>(ROUTES.sync + "/changes?campaignId=" + encodeURIComponent(campaign.id));
  const url = URL.createObjectURL(new Blob([JSON.stringify({ campaign: campaign.name, items }, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = campaign.name.replace(/[\\/:*?"<>|]+/g, "-") + " " + new Date().toISOString().slice(0, 10) + ".json";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function CampaignRow({ campaign, forget, refresh, active }: {
  campaign: Campaign; forget: () => void; refresh: () => void; active: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(campaign.name);
  const [description, setDescription] = useState(campaign.description ?? "");
  const [dialog, confirm] = useConfirm();
  const mutation = useMutation();
  const toast = useToast();
  const path = ROUTES.campaigns + "/" + campaign.id;
  return <Card as="li" className="world-campaign-card" interactive selected={active}
    title={editing ? campaign.name : <Link className="ui-card-link" to={worldUrl(campaign.id)}>{campaign.name}</Link>}>
    {dialog}
    {!editing && campaign.description && <p>{excerpt(campaign.description)}</p>}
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
    </form> : <details className="world-overflow is-below world-campaign-actions is-menu is-actions">
        <summary className="ui-button ui-ghost ui-icon-button" aria-label={t("world.actions")}><Icon name="more" /></summary>
        <div className="world-editor-overflow">
        <Button variant="ghost" icon="edit" disabled={mutation.busy} onClick={() => setEditing(true)}>{t("campaigns.rename")}</Button>
        <Button variant="ghost" icon="archive" disabled={mutation.busy} title={t("campaigns.backupHint")}
          onClick={() => void mutation.run(() => downloadBackup(campaign))}>{t("campaigns.backup")}</Button>
        <Button variant="ghost" icon="image" disabled={mutation.busy} onClick={async () => {
          if (!await confirm({ title: t("campaigns.cleanImages"), message: t("campaigns.cleanImagesHint"),
            tone: "danger", confirmLabel: t("campaigns.cleanImages") })) return;
          void mutation.run(async () => {
            const { removed } = await api<{ removed: string[] }>(ROUTES.assets.replace(":campaignId", campaign.id) + "/cleanup",
              { method: "POST", body: "{}" });
            toast.success(t("campaigns.imagesCleaned").replace("{count}", String(removed.length)));
          });
        }}>{t("campaigns.cleanImages")}</Button>
        <Button variant="ghost" icon="delete" disabled={mutation.busy} onClick={async () => {
          if (!await confirm({ title: t("campaigns.confirmDelete"), message: campaign.name, tone: "danger", confirmLabel: t("campaigns.delete") })) return;
          void mutation.run(async () => {
            await remove(path, campaign.version);
            if (localStorage.getItem(campaignKey) === campaign.id) forget();
            refresh();
          });
        }}>{t("campaigns.delete")}</Button>
        </div>
      </details>}
    <MutationError error={mutation.error} reload={refresh} />
  </Card>;
}
