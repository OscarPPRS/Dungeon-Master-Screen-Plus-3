import { useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { encounterCombat, type GeneratedEncounter, type GeneratedLoot } from "@dmsp/generators";
import { Danger, ROUTES, type Campaign, type ZoneProfile } from "@dmsp/shared";
import { api, ApiRequestError } from "../../core/api.js";
import { t } from "../../core/i18n.js";
import type { Encounter } from "../combat/model.js";
import { freshRecord } from "../map/requests.js";
import { ManageTables, TableTables } from "../tables/TablesPage.js";
import { tablesPath } from "../tables/requests.js";
import { EntityPicker } from "../world/EntityPicker.js";
import { campaignKey, save, sortedByName, useRequest } from "../world/requests.js";
import "./encounters.css";

export function GeneratorPages({ manage = false }: { manage?: boolean }) {
  const { pathname, search } = useLocation();
  const base = manage ? "/manage/generators" : "/table/generators";
  const encounters = pathname.replace(/\/$/, "") === base + "/encounters";
  return <>
    <nav className="encounter-links" aria-label={t("nav.generators")}>
      <Link to={base + search} aria-current={encounters ? undefined : "page"}>{t("tables.title")}</Link>
      <Link to={base + "/encounters" + search} aria-current={encounters ? "page" : undefined}>{t("encounters.title")}</Link>
    </nav>
    {encounters ? <EncounterPage manage={manage} /> : manage ? <ManageTables /> : <TableTables />}
  </>;
}

export const ManageGenerators = () => <GeneratorPages manage />;
export const TableGenerators = () => <GeneratorPages />;

function EncounterPage({ manage }: { manage: boolean }) {
  const [query, setQuery] = useSearchParams();
  const result = useRequest<Campaign[]>(ROUTES.campaigns, 0, true);
  const campaigns = sortedByName(result?.data ?? []);
  const scope = query.get("campaign") ?? localStorage.getItem(campaignKey);
  const selected = campaigns.find(row => row.id === scope);
  return <section className="encounter-page">
    <h1>{t("encounters.title")}</h1>
    {!result && <p role="status">{t("world.loading")}</p>}
    {result?.error && <p role="alert">{result.error}</p>}
    {result?.data && <label>{t("encounters.campaign")}
      <select value={selected?.id ?? ""} onChange={event => {
        const id = event.target.value;
        setQuery({ campaign: id });
      }}>
        <option value="">{t("campaigns.choose")}</option>
        {campaigns.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select>
    </label>}
    {selected && <Workspace key={selected.id} campaignId={selected.id} manage={manage} />}
  </section>;
}

type Preview = { kind: "encounter"; data: GeneratedEncounter; id: string } | { kind: "loot"; data: GeneratedLoot };
type ZoneTables = { profile: ZoneProfile; tables: { id: string; name: string }[] };

function Workspace({ campaignId, manage }: { campaignId: string; manage: boolean }) {
  const [zoneId, setZone] = useState<string | null>(null);
  const [tableId, setTable] = useState("");
  const [partySize, setPartySize] = useState(4);
  const [partyLevel, setPartyLevel] = useState(3);
  const [count, setCount] = useState(3);
  const [danger, setDanger] = useState<ZoneProfile["danger"] | "">("");
  const [anyBiome, setAnyBiome] = useState(false);
  const [includeItem, setIncludeItem] = useState(true);
  const [hp, setHp] = useState<number>(NaN);
  const [preview, setPreview] = useState<Preview>();
  const [saved, setSaved] = useState<string>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState("");
  const zone = useRequest<ZoneTables>(zoneId ? tablesPath(campaignId) + "/zone/" + zoneId : null);
  const combatPath = ROUTES.combats.replace(":campaignId", campaignId);
  const reference = manage ? "/manage/reference" : "/table/reference";

  async function perform(action: () => Promise<void>, errorKey: "encounters.rollFailed" | "encounters.sendingFailed") {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch {
      setError(t(errorKey));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function generate(kind: Preview["kind"]) {
    void perform(async () => {
      setPreview(undefined);
      setSaved(undefined);
      const path = ROUTES.generate.replace(":campaignId", campaignId) + "/" + kind;
      const context = { zoneId: zoneId ?? undefined, tableId: tableId || undefined, partySize, partyLevel };
      if (kind === "loot") {
        setPreview({ kind, data: await save<GeneratedLoot>(path, { ...context, includeItem }) });
        return;
      }
      const data = await save<GeneratedEncounter>(path, { ...context, count, danger: danger || undefined, anyBiome });
      setHp(data.creature?.hp ?? NaN);
      setPreview({ kind, data, id: freshRecord().id });
    }, "encounters.rollFailed");
  }

  function send() {
    if (preview?.kind !== "encounter" || !preview.data.creature || saved || !Number.isInteger(hp) || hp < 0 || hp > 999999) return;
    const { id, data: { count, creature } } = preview;
    void perform(async () => {
      const payload = encounterCombat(id, creature, count, hp, () => freshRecord().id);
      try {
        await save<Encounter>(combatPath, payload);
      } catch (reason) {
        if (!(reason instanceof ApiRequestError && reason.code === "version_conflict")) throw reason;
        // A previous attempt can have committed before the response reached the tablet.
        await api<Encounter>(combatPath + "/" + id);
      }
      setSaved(id);
    }, "encounters.sendingFailed");
  }

  const itemLink = (ref: string, name: string) => <Link to={reference + "?" + new URLSearchParams({ ref })}>{name}</Link>;
  const numberField = (
    label: "encounters.partySize" | "encounters.partyLevel" | "encounters.count" | "encounters.hp",
    value: number, set: (value: number) => void, min: number, max: number,
  ) => <label>{t(label)}
    <input required type="number" min={min} max={max} value={Number.isNaN(value) ? "" : value}
      onChange={event => set(event.target.valueAsNumber)} />
  </label>;

  return <>
    <form onSubmit={event => {
      event.preventDefault();
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      generate(submitter?.getAttribute("value") === "loot" ? "loot" : "encounter");
    }}>
      <fieldset disabled={busy}>
        <EntityPicker campaignId={campaignId} value={zoneId} types={["location"]} label={t("tables.zone")}
          onChange={id => { setZone(id); setTable(""); setPreview(undefined); setSaved(undefined); }} />
        {!zoneId && <p>{t("encounters.defaultZone")}</p>}
        {zoneId && !zone && <p role="status">{t("world.loading")}</p>}
        {zone?.error && <p role="alert">{zone.error}</p>}
        {zone?.data && <>
          <p>{t("tables.biome")} {zone.data.profile.biome} · {t("world.field.wealth")} {t(`world.option.${zone.data.profile.wealth}`)}</p>
          <label>{t("encounters.table")}
            <select value={tableId} onChange={event => setTable(event.target.value)}>
              <option value="">{t("world.none")}</option>
              {zone.data.tables.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
            </select>
          </label>
        </>}
        {numberField("encounters.partySize", partySize, setPartySize, 1, 12)}
        {numberField("encounters.partyLevel", partyLevel, setPartyLevel, 1, 20)}
        {numberField("encounters.count", count, setCount, 1, 20)}
        <label>{t("encounters.danger")}
          <select value={danger} onChange={event => setDanger(Danger.safeParse(event.target.value).data ?? "")}>
            <option value="">{t("encounters.inherit")}</option>
            {Danger.options.map(value => <option value={value} key={value}>{t(`world.option.${value}`)}</option>)}
          </select>
        </label>
        <label><input type="checkbox" checked={anyBiome} onChange={event => setAnyBiome(event.target.checked)} />{t("encounters.anyBiome")}</label>
        <label><input type="checkbox" checked={includeItem} onChange={event => setIncludeItem(event.target.checked)} />{t("encounters.includeItem")}</label>
        <div className="encounter-links">
          <button type="submit" value="encounter" disabled={Boolean(zoneId && !zone?.data)}>{t("encounters.generate")}</button>
          <button type="submit" value="loot" disabled={Boolean(zoneId && !zone?.data)}>{t("encounters.loot")}</button>
        </div>
      </fieldset>
    </form>
    {busy && <p role="status">{t("world.loading")}</p>}
    {error && <p role="alert">{error}</p>}
    {preview && <section aria-live="polite">
      <h2>{t(preview.kind === "encounter" ? "encounters.encounterResult" : "encounters.lootResult")}</h2>
      {!preview.data.bookAvailable && <p>{t("encounters.noBook")}</p>}
      {preview.kind === "encounter" ? <>
        <p>{t("encounters.approxCr")} {Number(preview.data.targetCr.toFixed(2))}</p>
        {preview.data.creature ? <>
          <p>{preview.data.count} × {itemLink(preview.data.creature.ref, preview.data.creature.name)} · {t("reference.cr")} {preview.data.creature.cr}</p>
          {!saved && <form onSubmit={event => { event.preventDefault(); send(); }}>
            <fieldset disabled={busy}>
              {preview.data.creature.hp === null && <p>{t("encounters.hpMissing")}</p>}
              {numberField("encounters.hp", hp, setHp, 0, 999999)}
              <button type="submit">{t("encounters.send")}</button>
            </fieldset>
          </form>}
          {saved && <Link to={"/table/combat?" + new URLSearchParams({ campaign: campaignId, encounter: saved })}>{t("encounters.open")}</Link>}
        </> : preview.data.bookAvailable && <p>{t("encounters.noCreature")}</p>}
      </> : <>
        <p>{t("encounters.coins")} {preview.data.gold}</p>
        {preview.data.item && <p>{itemLink(preview.data.item.ref, preview.data.item.name)}</p>}
      </>}
      {preview.data.table && <p><strong>{preview.data.table.name}</strong> · {preview.data.table.entry.text}</p>}
    </section>}
  </>;
}
