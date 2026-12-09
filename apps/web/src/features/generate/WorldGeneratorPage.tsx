import { useState } from "react";
import { coinParts, formatCoins, type WorldDraft, type WorldGenerator, type WorldParameters, type WorldPreview } from "@dmsp/generators";
import { BUILTIN_BIOMES, Civilization, DEFAULT_ZONE_PROFILE, ROUTES, Wealth, type Campaign, type Entity, type ZoneProfile } from "@dmsp/shared";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { getLanguage, t } from "../../core/i18n.js";
import {
  Badge, Button, Card, CardGrid, Chip, EmptyState, Icon, IconButton, SkeletonCard, entityIcon, readStored, useConfirm, useToast, writeStored,
} from "../../core/ui/index.js";
import { tablesPath } from "../tables/requests.js";
import { EntityPicker } from "../world/EntityPicker.js";
import { MutationError, fieldLabel, useMutation } from "../world/controls.js";
import { campaignKey, entitiesPath, save, useRequest, worldUrl } from "../world/requests.js";
import "./world-generator.css";

const kinds = ["settlement", "shop", "npc"] as const;
const quickKinds = ["npc", "shop"] as const;
const entityKinds = { settlement: "location", shop: "shop", npc: "npc" } as const;

type DraftField = "name" | "summary" | "body" | "civilization" | "businessType" | "profession" | "motivation" | "quirk" | "voice";
type Target = DraftField | number | "all" | "inventory";
type InventoryItem = Extract<WorldDraft, { type: "shop" }>["data"]["inventory"][number];
const commonFields = ["name", "summary", "body"] as const;
const npcFields = ["profession", "motivation", "quirk", "voice"] as const;
const blankItem: InventoryItem = { ref: null, name: "", quantity: null, priceCp: null, hiddenDc: null, notes: "" };

function getField(draft: WorldDraft, field: DraftField): string {
  if (field === "name" || field === "summary" || field === "body") return draft[field];
  if (field === "civilization" && draft.type === "location") return draft.data.zone.civilization ?? "wilderness";
  if (field === "businessType" && draft.type === "shop") return draft.data.businessType;
  if (field !== "civilization" && field !== "businessType" && draft.type === "npc") return draft.data[field];
  return "";
}

function setField(draft: WorldDraft, field: DraftField, value: string): WorldDraft {
  if (field === "name" || field === "summary" || field === "body") return { ...draft, [field]: value };
  if (field === "civilization" && draft.type === "location") {
    const civilization = Civilization.parse(value);
    return { ...draft, data: { ...draft.data, zone: { ...draft.data.zone, civilization } } };
  }
  if (field === "businessType" && draft.type === "shop") return { ...draft, data: { ...draft.data, businessType: value } };
  if (draft.type === "npc" && field !== "civilization" && field !== "businessType") return { ...draft, data: { ...draft.data, [field]: value } };
  return draft;
}

export function biomeLabel(biome: string) {
  const builtIn = BUILTIN_BIOMES.find(value => value === biome);
  return builtIn ? t(`generate.biome.${builtIn}`) : biome;
}

export function useGeneratorZone(campaignId: string, enabled: boolean) {
  const [params] = useSearchParams();
  const sessionId = enabled ? params.get("session") : null;
  const session = useRequest<{ locationId?: string | null }>(sessionId
    ? ROUTES.sessions.replace(":campaignId", campaignId) + "/" + encodeURIComponent(sessionId) : null);
  const storageKey = "dmsp.generator.zone." + campaignId;
  const [override, setOverride] = useState<string | null>();
  const last = enabled ? readStored(storageKey) : null;
  const proposed = override === undefined ? session?.data?.locationId ?? (last || null) : override;
  const location = useRequest<Entity>(proposed ? entitiesPath(campaignId) + "/" + encodeURIComponent(proposed) : null);
  return {
    id: location?.error || (location?.data && location.data.type !== "location") ? null : proposed,
    name: location?.data?.name,
    loading: Boolean((sessionId && !session && override === undefined) || (proposed && !location)),
    set(id: string | null) {
      setOverride(id);
      writeStored(storageKey, id ?? "");
    },
  };
}

export default function WorldGeneratorPage({ table = false, quick = false }: { table?: boolean; quick?: boolean }) {
  const [params] = useSearchParams();
  const scope = params.get("campaign") ?? localStorage.getItem(campaignKey);
  const campaigns = useRequest<Campaign[]>(ROUTES.campaigns, 0, true);
  const options = campaigns?.data ?? [];
  const campaignId = options.find(campaign => campaign.id === scope)?.id ?? (!scope ? options[0]?.id : undefined);

  return <section className="world-stack generator-world">
    <h2>{t(quick ? "generate.quick" : "generate.world.title")}</h2>
    {campaigns?.error && <p role="alert">{campaigns.error}</p>}
    {!campaigns && <SkeletonCard />}
    {campaigns?.data && !campaignId && <EmptyState icon="dice" title={t("generate.world.noCampaign")} />}
    {campaignId && <Workspace key={campaignId} campaignId={campaignId} table={table} quick={quick} />}
  </section>;
}

function Workspace({ campaignId, table, quick }: { campaignId: string; table: boolean; quick: boolean }) {
  const [params] = useSearchParams();
  const [kind, setKind] = useState<WorldGenerator>(quick ? "npc" : "settlement");
  const zone = useGeneratorZone(campaignId, table);
  const parentId = zone.id;
  const zoneProfile = useRequest<{ profile: ZoneProfile }>(parentId ? tablesPath(campaignId) + "/zone/" + parentId : null);
  const profile = zoneProfile?.data?.profile ?? DEFAULT_ZONE_PROFILE;
  const [parameters, setParameters] = useState<WorldParameters>({});
  const [preview, setPreview] = useState<WorldPreview & { id: string }>();
  const [saved, setSaved] = useState<Entity>();
  const [dirty, setDirty] = useState(false);
  const [locked, setLocked] = useState<Set<DraftField | number>>(new Set());
  const mutation = useMutation();
  const [dialog, confirm] = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();
  const path = ROUTES.generate.replace(":campaignId", campaignId) + "/world";
  const draft = preview?.draft;
  const itemCount = parameters.itemCount ?? ((parameters.wealth ?? profile.wealth) === "destitute" ? 1 : 3);
  const ready = !zone.loading && (!parentId || Boolean(zoneProfile?.data));

  async function replaceDraft() {
    return !dirty || await confirm({ title: t("generate.discardDraft"), message: t("generate.discardDraftHint"), tone: "danger" });
  }

  function reset() {
    setPreview(undefined);
    setSaved(undefined);
    setDirty(false);
    setLocked(new Set());
  }

  async function changeKind(next: WorldGenerator) {
    if (kind === next || !await replaceDraft()) return;
    setKind(next);
    reset();
  }

  function edit(next: WorldDraft) {
    if (!preview) return;
    setPreview({ ...preview, draft: next });
    setDirty(true);
  }

  async function generate(nextKind = kind, target?: Target) {
    if (!ready || (!target && !await replaceDraft())) return;
    await mutation.run(async () => {
      const result = await save<WorldPreview>(path + "/preview", {
        kind: nextKind, parentId, parameters: {
          ...parameters, ...(typeof target === "number" && { itemCount: 12 }),
          businessType: parameters.businessType?.trim() || undefined, language: getLanguage(),
        },
      });
      if (!draft || !preview || target === undefined) {
        setKind(nextKind);
        setPreview({ ...result, id: crypto.randomUUID() });
        setSaved(undefined);
        setDirty(false);
        setLocked(new Set());
        return;
      }

      let next = draft;
      const fields: DraftField[] = [...commonFields];
      if (draft.type === "npc") fields.push(...npcFields);
      if (draft.type === "location") fields.push("civilization");
      if (draft.type === "shop") fields.push("businessType");
      for (const field of fields) {
        if (target === field || (target === "all" && !locked.has(field))) {
          next = setField(next, field, getField(result.draft, field));
        }
      }
      if (next.type === "shop" && result.draft.type === "shop") {
        const { inventory } = result.draft.data;
        const old = next.data.inventory;
        const stock = target === "inventory" || target === "all"
          ? Array.from({ length: Math.max(inventory.length, old.length) }, (_, index) =>
            locked.has(index) ? old[index] : inventory[index] ?? old[index]).filter((item): item is InventoryItem => Boolean(item))
          : typeof target === "number"
            ? old.map((item, index) => index === target
              ? inventory.find(row => row.name !== item.name && !old.some(entry => entry.name === row.name)) ?? item : item)
            : old;
        next = { ...next, data: { ...next.data, wealth: result.profile.wealth, inventory: stock } };
      }
      const cultureName = target === "name" || (target === "all" && !locked.has("name")) ? result.cultureName : preview.cultureName;
      setPreview({ ...preview, draft: next, profile: result.profile, cultureName });
      setDirty(true);
    });
  }

  function toggleLock(field: DraftField | number) {
    setLocked(previous => {
      const next = new Set(previous);
      if (next.has(field)) next.delete(field);
      else next.add(field);
      return next;
    });
  }

  function updateInventory(inventory: InventoryItem[]) {
    if (draft?.type === "shop") edit({ ...draft, data: { ...draft.data, inventory } });
  }

  function fieldControls(field: DraftField | number, label: string) {
    return <span className="generator-controls">
      <IconButton icon="dice" label={t("generate.rerollField") + " " + label}
        disabled={locked.has(field) || !ready} onClick={() => void generate(kind, field)} />
      <IconButton icon={locked.has(field) ? "lock" : "pin"} label={t("generate.lockField") + " " + label}
        pressed={locked.has(field)} onClick={() => toggleLock(field)} />
    </span>;
  }

  function renderField(field: DraftField) {
    if (!draft) return null;
    const label = field === "body" ? t("world.body") : fieldLabel(field);
    const value = getField(draft, field);
    const set = (next: string) => edit(setField(draft, field, next));
    return <div key={field} className="generator-field">
      <label>{label}
        {field === "civilization" ? <select value={value} onChange={event => set(event.target.value)}>
          {Civilization.options.map(option => <option value={option} key={option}>{t(`world.option.${option}`)}</option>)}
        </select> : field === "body" || field === "summary" ? <textarea rows={field === "body" ? 4 : 2}
          value={value} onChange={event => set(event.target.value)} />
          : <input required={field === "name"} value={value} onChange={event => set(event.target.value)} />}
      </label>
      {!saved && fieldControls(field, label)}
    </div>;
  }

  const encounterParams = new URLSearchParams(params);
  encounterParams.set("campaign", campaignId);
  encounterParams.set("quick", "encounter");

  async function copyName() {
    if (!draft) return;
    try {
      await navigator.clipboard.writeText(draft.name);
      toast.success(t("generate.nameCopied"));
    } catch {
      toast.error(t("tables.copyFailed"));
    }
  }

  return <>
    {dialog}
    <fieldset className="world-plain world-stack" disabled={mutation.busy}>
      <div className="generator-zone">
        <span><Icon name="pin" /> {t("tables.zone")}</span>
        {quick && zone.name ? <Chip icon="pin" onRemove={() => {
          void replaceDraft().then(ok => { if (ok) { zone.set(null); setParameters({}); reset(); } });
        }}>{zone.name}</Chip>
          : <EntityPicker campaignId={campaignId} value={parentId} label={t("tables.zone")}
            types={["location"]} onChange={id => {
              void replaceDraft().then(ok => { if (ok) { zone.set(id); setParameters({}); reset(); } });
            }} />}
      </div>
      {!parentId && !quick && <small>{t("generate.world.root")}</small>}
      {zoneProfile?.error && <p role="alert">{zoneProfile.error}</p>}
      <CardGrid view="grid">
        {(quick ? quickKinds : kinds).map(value => <Button icon={entityIcon(entityKinds[value])} key={value}
          className="generator-tile" variant={kind === value && !quick ? "primary" : "secondary"}
          aria-pressed={!quick ? kind === value : undefined} disabled={quick && !ready}
          onClick={() => void (quick ? generate(value) : changeKind(value))}>{t(`generate.world.${value}`)}</Button>)}
        {quick && <Button className="generator-tile" icon="combat" disabled={!ready}
          onClick={() => void replaceDraft().then(ok => { if (ok) navigate("/table/generators/encounters?" + encounterParams); })}>
          {t("encounters.kind.encounter")}
        </Button>}
      </CardGrid>
      {!quick && <>
        <details className="generator-adjust">
          <summary>{t("generate.adjust")}</summary>
          <div className="generator-chips" role="group" aria-label={fieldLabel("wealth")}>
            <span className="generator-chips-label">{fieldLabel("wealth")}</span>
            {Wealth.options.map(value => <Chip key={value} selected={(parameters.wealth ?? profile.wealth) === value}
              onClick={() => setParameters({ ...parameters, wealth: value })}>{t(`world.option.${value}`)}</Chip>)}
          </div>
          <div className="generator-chips" role="group" aria-label={fieldLabel("civilization")}>
            <span className="generator-chips-label">{fieldLabel("civilization")}</span>
            {Civilization.options.map(value => <Chip key={value} selected={(parameters.civilization ?? profile.civilization) === value}
              onClick={() => setParameters({ ...parameters, civilization: value })}>{t(`world.option.${value}`)}</Chip>)}
          </div>
          {kind === "shop" && <div className="generator-controls">
            <label>{fieldLabel("businessType")}<input value={parameters.businessType ?? ""} placeholder={t("generate.randomBusiness")}
              maxLength={120} onChange={event => setParameters({ ...parameters, businessType: event.target.value })} /></label>
            <div className="generator-chips" role="group" aria-label={t("generate.itemCount")}>
              <span className="generator-chips-label">{t("generate.itemCount")}</span>
              <IconButton icon="chevron-down" label={t("encounters.decrease")} disabled={itemCount <= 1}
                onClick={() => setParameters({ ...parameters, itemCount: itemCount - 1 })} />
              <output>{itemCount}</output>
              <IconButton icon="chevron-up" label={t("encounters.increase")} disabled={itemCount >= 12}
                onClick={() => setParameters({ ...parameters, itemCount: itemCount + 1 })} />
            </div>
          </div>}
          {(parameters.wealth || parameters.civilization || parameters.businessType || parameters.itemCount) &&
            <Button icon="undo" onClick={() => setParameters({})}>{t("generate.useZone")}</Button>}
        </details>
        {!preview && <Button variant="primary" icon="dice" disabled={!ready}
          onClick={() => void generate()}>{t("generate.world.preview")}</Button>}
      </>}
    </fieldset>
    {mutation.busy && !preview && <SkeletonCard />}
    <MutationError error={mutation.error} />
    {preview && draft && <Card key={preview.id} className="anim-rise" entity={draft.type} icon={entityIcon(draft.type)}
      title={saved?.name ?? t("generate.world.review")}>
      <form className="world-stack" onSubmit={event => {
        event.preventDefault();
        void mutation.run(async () => {
          const entity = await save<Entity>(path + "/save", { id: preview.id, cultureName: preview.cultureName, draft });
          const href = worldUrl(campaignId, entity.id, table);
          setSaved(entity);
          setDirty(false);
          toast.success(t("generate.world.saved") + " " + entity.name, { action: { label: t("generate.open"), onClick: () => navigate(href) } });
        });
      }}>
        <div className="generator-controls">
          <Chip icon="pin">{biomeLabel(preview.profile.biome)}</Chip>
          <Chip>{t(`world.option.${preview.profile.danger}`)}</Chip>
          <Chip>{t(`world.option.${preview.profile.wealth}`)}</Chip>
          <Chip>{t(`world.option.${preview.profile.civilization}`)}</Chip>
          {preview.profile.tone.map(tone => <Chip key={tone}>{tone}</Chip>)}
        </div>
        <fieldset className="world-stack world-plain" disabled={mutation.busy || Boolean(saved)}>
          {commonFields.map(renderField)}
          {draft.type === "location" && renderField("civilization")}
          {draft.type === "npc" && npcFields.map(renderField)}
          {draft.type === "shop" && <>
            {renderField("businessType")}
            <h3>{fieldLabel("inventory")}</h3>
            {draft.data.inventory.map((item, index, inventory) => {
              const setItem = (patch: Partial<InventoryItem>) => updateInventory(inventory.map((row, i) => i === index ? { ...row, ...patch } : row));
              const coins = item.priceCp === null ? null : coinParts(item.priceCp);
              return <div key={index} className="generator-stock">
                <label>{fieldLabel("name")}<input required value={item.name} onChange={event => setItem({ name: event.target.value, ref: null })} /></label>
                {([100, 10, 1] as const).map((factor, coin) => <label key={factor}>{t(`generate.coin.${factor}`)}
                  <input type="number" min={0} step={1} value={coins?.[coin] ?? ""} onChange={event => {
                    const value = event.target.valueAsNumber;
                    const others = (item.priceCp ?? 0) - (coins?.[coin] ?? 0) * factor;
                    const price = others + (Number.isSafeInteger(value) ? Math.max(value, 0) * factor : 0);
                    if (Number.isSafeInteger(price)) setItem({ priceCp: price || (Number.isNaN(value) ? null : 0) });
                  }} />
                </label>)}
                <label>{t("generate.quantity")}<input type="number" min={0} step={1} value={item.quantity ?? ""}
                  placeholder="∞" title={t("generate.unlimited")} onChange={event => setItem({ quantity: event.target.value === "" ? null : event.target.valueAsNumber })} /></label>
                {!saved && <div className="generator-controls">
                  {fieldControls(index, item.name)}
                  <IconButton icon="delete" label={t("world.remove") + " " + item.name} onClick={() => {
                    updateInventory(inventory.filter((_, i) => i !== index));
                    setLocked(new Set([...locked].flatMap(field => field === index ? [] : [typeof field === "number" && field > index ? field - 1 : field])));
                  }} />
                </div>}
                {item.priceCp !== null && <Badge>{formatCoins(item.priceCp, getLanguage())}</Badge>}
              </div>;
            })}
            <Button icon="plus" onClick={() => updateInventory([...draft.data.inventory, blankItem])}>{t("generate.addItem")}</Button>
          </>}
        </fieldset>
        <div className="generator-controls">
          {saved ? <>
            <Badge tone="ok">{t("generate.world.saved")}</Badge>
            <Link to={worldUrl(campaignId, saved.id, table)}>{t("generate.open")}</Link>
            <Button icon="dice" disabled={mutation.busy || !ready} onClick={() => void generate()}>{t("generate.another")}</Button>
          </> : <>
            <Button icon="dice" disabled={mutation.busy || !ready} onClick={() => void generate(kind, "all")}>{t("generate.rerollUnlocked")}</Button>
            <Button type="submit" variant="primary" icon="save" disabled={mutation.busy || !draft.name.trim()}>{t("generate.world.save")}</Button>
          </>}
          <Button icon="scroll" disabled={!draft.name.trim()} onClick={() => void copyName()}>{t("generate.copyName")}</Button>
        </div>
      </form>
    </Card>}
  </>;
}
