import { useState } from "react";
import type { WorldGenerator, WorldPreview } from "@dmsp/generators";
import { ROUTES, type Campaign, type Entity } from "@dmsp/shared";
import { Link, useSearchParams } from "react-router-dom";
import { t } from "../../core/i18n.js";
import { EntityPicker } from "../world/EntityPicker.js";
import { Field, MutationError, fieldLabel, useMutation } from "../world/controls.js";
import { campaignKey, save, sortedByName, useRequest, worldUrl } from "../world/requests.js";

const kinds = ["settlement", "shop", "npc"] as const;

export function TableWorldGenerator() {
  return <WorldGeneratorPage table />;
}

export default function WorldGeneratorPage({ table = false }: { table?: boolean }) {
  const [params, setParams] = useSearchParams();
  const scope = params.get("campaign") ?? localStorage.getItem(campaignKey);
  const campaigns = useRequest<Campaign[]>(ROUTES.campaigns, 0, true);
  const options = sortedByName(campaigns?.data ?? []);
  const campaignId = options.find(campaign => campaign.id === scope)?.id ?? options[0]?.id;

  return <section className="world-stack">
    <Link to={"../generators" + (campaignId ? "?campaign=" + campaignId : "")}>{t("generate.world.tables")}</Link>
    <h1>{t("generate.world.title")}</h1>
    <label className="world-field">{t("campaigns.current")}
      <select value={campaignId ?? ""} disabled={!options.length}
        onChange={event => setParams({ campaign: event.target.value })}>
        {!options.length && <option value="">{t("world.choose")}</option>}
        {options.map(campaign => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
      </select>
    </label>
    {campaigns?.error && <p role="alert">{campaigns.error}</p>}
    {!campaigns && <p role="status">{t("world.loading")}</p>}
    {campaigns?.data?.length === 0 && <p>{t("generate.world.noCampaign")}</p>}
    {campaignId && <Workspace key={campaignId} campaignId={campaignId} table={table} />}
  </section>;
}

function Workspace({ campaignId, table }: { campaignId: string; table: boolean }) {
  const [kind, setKind] = useState<WorldGenerator>("settlement");
  const [parentId, setParentId] = useState<string | null>(null);
  const [preview, setPreview] = useState<WorldPreview & { id: string }>();
  const [saved, setSaved] = useState<Entity>();
  const mutation = useMutation();
  const path = ROUTES.generate.replace(":campaignId", campaignId) + "/world";
  const draft = preview?.draft;
  function reset() {
    setPreview(undefined);
    setSaved(undefined);
  }

  return <div className="world-stack">
    <fieldset className="world-panel world-stack" disabled={mutation.busy}>
      <label className="world-field">{t("generate.world.kind")}
        <select value={kind} onChange={event => { setKind(event.target.value as WorldGenerator); reset(); }}>
          {kinds.map(value => <option key={value} value={value}>{t(`generate.world.${value}`)}</option>)}
        </select>
      </label>
      <div className="world-field">
        <span>{fieldLabel("parentId")}</span>
        <EntityPicker campaignId={campaignId} value={parentId} label={fieldLabel("parentId")}
          types={["location"]} onChange={id => { setParentId(id); reset(); }} />
        {!parentId && <small>{t("generate.world.root")}</small>}
      </div>
      <button type="button" onClick={() => {
        reset();
        void mutation.run(async () => {
          const result = await save<WorldPreview>(path + "/preview", { kind, parentId });
          setPreview({ ...result, id: crypto.randomUUID() });
        });
      }}>{t("generate.world.preview")}</button>
    </fieldset>
    {preview && draft && <form className="world-panel world-stack" onSubmit={event => {
      event.preventDefault();
      void mutation.run(async () => {
        const entity = await save<Entity>(path + "/save", { id: preview.id, cultureName: preview.cultureName, draft });
        setSaved(entity);
        setPreview(undefined);
      });
    }}>
      <fieldset className="world-stack world-plain" disabled={mutation.busy}>
        <legend>{t("generate.world.review")}</legend>
        <p>{[preview.profile.biome, preview.profile.danger, preview.profile.wealth, ...preview.profile.tone].join(" · ")}</p>
        <Field name="name"><input required value={draft.name}
          onChange={event => setPreview({ ...preview, draft: { ...draft, name: event.target.value } })} /></Field>
        <Field name="summary"><textarea value={draft.summary}
          onChange={event => setPreview({ ...preview, draft: { ...draft, summary: event.target.value } })} /></Field>
        <label className="world-field">{t("world.body")}<textarea rows={4} value={draft.body}
          onChange={event => setPreview({ ...preview, draft: { ...draft, body: event.target.value } })} /></label>
        {draft.type === "location" && <dl>
          <dt>{fieldLabel("civilization")}</dt><dd>{draft.data.zone.civilization}</dd>
        </dl>}
        {draft.type === "shop" && <dl>
          <dt>{fieldLabel("businessType")}</dt><dd>{draft.data.businessType}</dd>
          <dt>{fieldLabel("inventory")}</dt><dd><ul>
            {draft.data.inventory.map(item => <li key={item.name}>{item.name} · {item.priceCp} {t("generate.world.coin")}</li>)}
          </ul></dd>
        </dl>}
        {draft.type === "npc" && <dl>
          <dt>{fieldLabel("profession")}</dt><dd>{draft.data.profession}</dd>
          <dt>{fieldLabel("motivation")}</dt><dd>{draft.data.motivation}</dd>
          <dt>{fieldLabel("quirk")}</dt><dd>{draft.data.quirk}</dd>
        </dl>}
        <button className="world-primary" disabled={!draft.name.trim()}>{t("generate.world.save")}</button>
      </fieldset>
    </form>}
    <MutationError error={mutation.error} />
    {saved && <p role="status">{t("generate.world.saved")} <Link to={worldUrl(campaignId, saved.id, table)}>{saved.name}</Link></p>}
  </div>;
}
