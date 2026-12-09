import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { encounterCombat, encounterDifficulty, formatCoins, type GeneratedEncounter, type GeneratedLoot } from "@dmsp/generators";
import { Danger, ROUTES, type Campaign, type EntityOf, type ZoneProfile } from "@dmsp/shared";
import { api, ApiRequestError } from "../../core/api.js";
import { getLanguage, t } from "../../core/i18n.js";
import { Badge, Button, Card, Chip, Icon, IconButton, PageHeader, Skeleton, useToast } from "../../core/ui/index.js";
import type { Encounter } from "../combat/model.js";
import WorldGeneratorPage, { biomeLabel, useGeneratorZone } from "../generate/WorldGeneratorPage.js";
import { freshRecord } from "../map/requests.js";
import { ManageTables, TableTables } from "../tables/TablesPage.js";
import { tablesPath } from "../tables/requests.js";
import { EntityPicker } from "../world/EntityPicker.js";
import { campaignKey, entitiesPath, save, useRequest } from "../world/requests.js";
import "./encounters.css";

export function GeneratorPages({ manage = false }: { manage?: boolean }) {
  const { pathname, search } = useLocation();
  const base = manage ? "/manage/generators" : "/table/generators";
  const tab = pathname.replace(/\/$/, "").slice(base.length);
  const params = new URLSearchParams(search);
  params.delete("quick");
  const linkQuery = params.size ? "?" + params : "";
  const links = [
    ...(!manage ? [{ suffix: "", label: t("generate.quick") }] : []),
    { suffix: manage ? "" : "/tables", label: t("tables.title") },
    { suffix: "/encounters", label: t("generate.encountersAndLoot") },
    { suffix: "/world", label: t("generate.worldTab") },
  ];
  return <>
    <PageHeader title={t("nav.generators")} />
    <nav className="encounter-links ui-segmented generator-tabs" aria-label={t("nav.generators")}>
      {links.map(({ suffix, label }) => <Link key={suffix} className="ui-button ui-ghost"
        to={base + suffix + linkQuery} aria-current={tab === suffix ? "page" : undefined}>{label}</Link>)}
    </nav>
    {tab === "/encounters" ? <EncounterPage manage={manage} />
      : tab === "/world" || (!manage && tab === "") ? <WorldGeneratorPage key={tab} table={!manage} quick={!tab} />
      : manage ? <ManageTables /> : <TableTables />}
  </>;
}

export const ManageGenerators = () => <GeneratorPages manage />;
export const TableGenerators = () => <GeneratorPages />;

function EncounterPage({ manage }: { manage: boolean }) {
  const [query] = useSearchParams();
  const result = useRequest<Campaign[]>(ROUTES.campaigns, 0, true);
  const scope = query.get("campaign") ?? localStorage.getItem(campaignKey);
  const selected = result?.data?.find(row => row.id === scope) ?? (!scope ? result?.data?.[0] : undefined);
  return <section className="encounter-page">
    <h2>{t("encounters.title")}</h2>
    {!result && <Skeleton />}
    {result?.error && <p role="alert">{result.error}</p>}
    {result?.data && !selected && <p>{t("campaigns.choose")}</p>}
    {selected && <Workspace key={selected.id + (query.get("quick") ?? "")} campaignId={selected.id} manage={manage}
      quick={!manage && query.get("quick") === "encounter"} />}
  </section>;
}

type Preview = { kind: "encounter"; data: GeneratedEncounter; id: string; levels: number[] } | { kind: "loot"; data: GeneratedLoot };
type Creature = NonNullable<GeneratedEncounter["creature"]>;
type ExtraGroup = { id: string; creature: Creature; count: number; hp: number };
type ZoneTables = { profile: ZoneProfile; tables: { id: string; name: string }[] };

function Workspace({ campaignId, manage, quick }: { campaignId: string; manage: boolean; quick: boolean }) {
  const generatorZone = useGeneratorZone(campaignId, !manage);
  const zoneId = generatorZone.id;
  const autoRolled = useRef(false);
  const [tableId, setTable] = useState("");
  const pcs = useRequest<EntityOf<"pc">[]>(entitiesPath(campaignId) + "?type=pc", 0, true);
  const party = (pcs?.data ?? []).filter(pc => pc.type === "pc" && pc.data.active);
  const [sizeOverride, setPartySize] = useState<number>();
  const [levelOverride, setPartyLevel] = useState<number>();
  const partySize = sizeOverride ?? (Math.min(party.length, 80) || 4);
  const partyLevel = levelOverride ?? (party.length
    ? Math.round(party.reduce((sum, pc) => sum + pc.data.level, 0) / party.length)
    : 3);
  const partyLevels = party.length && sizeOverride === undefined && levelOverride === undefined
    ? party.slice(0, partySize).map(pc => pc.data.level) : Array.from({ length: partySize }, () => partyLevel);
  const [includeParty, setIncludeParty] = useState(true);
  const [kind, setKind] = useState<Preview["kind"]>("encounter");
  const toast = useToast();
  const navigate = useNavigate();
  const [count, setCount] = useState(3);
  const [danger, setDanger] = useState<ZoneProfile["danger"] | "">("");
  const [anyBiomeOverride, setAnyBiome] = useState<boolean>();
  const anyBiome = anyBiomeOverride ?? (quick && !zoneId);
  const [includeItem, setIncludeItem] = useState(true);
  const [extraGroups, setExtraGroups] = useState<ExtraGroup[]>([]);
  const [hp, setHp] = useState<number>(NaN);
  const [preview, setPreview] = useState<Preview>();
  const [saved, setSaved] = useState<string>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState("");
  const zone = useRequest<ZoneTables>(zoneId ? tablesPath(campaignId) + "/zone/" + zoneId : null);
  const combatPath = ROUTES.combats.replace(":campaignId", campaignId);
  const reference = manage ? "/manage/reference" : "/table/reference";

  const combatUrl = (id: string) => (manage ? "/manage/combat?" : "/table/combat?")
    + new URLSearchParams({ campaign: campaignId, encounter: id });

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

  function generate(kind: Preview["kind"], reroll = false) {
    void perform(async () => {
      const path = ROUTES.generate.replace(":campaignId", campaignId) + "/" + kind;
      const context = { zoneId: zoneId ?? undefined, tableId: tableId || undefined, partySize, partyLevel };
      if (kind === "loot") {
        setPreview({ kind, data: await save<GeneratedLoot>(path, { ...context, includeItem }) });
        setSaved(undefined);
        return;
      }
      const previous = reroll && preview?.kind === "encounter" ? preview : undefined;
      const levels = previous?.levels ?? partyLevels;
      const data = await save<GeneratedEncounter>(path, {
        ...context, count: previous?.data.count ?? count, danger: danger || undefined, anyBiome,
        excludeRef: previous?.data.creature?.ref, partyLevels: levels,
      });
      if (previous && !data.creature) {
        setError(t("encounters.noAlternate"));
        return;
      }
      setSaved(undefined);
      if (!previous) setExtraGroups([]);
      setHp(data.creature?.hp ?? NaN);
      setPreview({ kind, data, id: freshRecord().id, levels });
    }, "encounters.rollFailed");
  }

  useEffect(() => {
    if (!quick || autoRolled.current || !pcs?.data || generatorZone.loading || (zoneId && !zone?.data)) return;
    autoRolled.current = true;
    generate("encounter");
  });

  function changeGroup(existing?: ExtraGroup) {
    if (preview?.kind !== "encounter" || !preview.data.creature || saved) return;
    void perform(async () => {
      const path = ROUTES.generate.replace(":campaignId", campaignId) + "/encounter";
      const size = existing?.count ?? 1;
      const data = await save<GeneratedEncounter>(path, {
        zoneId: zoneId ?? undefined, partySize, partyLevel, partyLevels: preview.levels, count: size,
        danger: danger || undefined, anyBiome, excludeRef: existing?.creature.ref ?? preview.data.creature?.ref,
      });
      if (!data.creature) {
        setError(t("encounters.noAlternate"));
        return;
      }
      const group = { id: existing?.id ?? freshRecord().id, creature: data.creature, count: size, hp: data.creature.hp ?? NaN };
      setExtraGroups(previous => existing ? previous.map(row => row.id === group.id ? group : row) : [...previous, group]);
    }, "encounters.rollFailed");
  }

  function editGroup(id: string, patch: Partial<ExtraGroup>) {
    setExtraGroups(previous => previous.map(row => row.id === id ? { ...row, ...patch } : row));
  }

  function send() {
    const validHp = (value: number) => Number.isInteger(value) && value >= 0 && value <= 999999;
    if (preview?.kind !== "encounter" || !preview.data.creature || saved || !validHp(hp) ||
      !extraGroups.every(group => validHp(group.hp))) return;
    const { id, data: { count, creature } } = preview;
    const total = extraGroups.reduce((sum, group) => sum + group.count, count);
    if (total + (includeParty ? party.length : 0) > 100) {
      setError(t("encounters.rosterLimit"));
      return;
    }
    void perform(async () => {
      const payload = encounterCombat(id, creature, count, hp, () => freshRecord().id);
      const extras = extraGroups.flatMap(group => encounterCombat(group.id, group.creature, group.count, group.hp,
        () => freshRecord().id).combatants);
      // Same shape as the combat tracker's "Add party": the PC id doubles as the combatant id.
      const allies = includeParty ? party.map(pc => ({
        id: pc.id, name: pc.name.trim().slice(0, 120) || pc.id, kind: "pc" as const, initiative: 0,
        hp: pc.data.maxHp ?? 0, maxHp: pc.data.maxHp ?? 0, ...(pc.data.ac !== undefined && { ac: pc.data.ac }), conditions: [],
      })) : [];
      try {
        await save<Encounter>(combatPath, { ...payload, combatants: [...payload.combatants, ...extras, ...allies] });
      } catch (reason) {
        if (!(reason instanceof ApiRequestError && reason.code === "version_conflict")) throw reason;
        // A previous attempt can have committed before the response reached the tablet.
        await api<Encounter>(combatPath + "/" + id);
      }
      setSaved(id);
      toast.success(t("encounters.sentToCombat"), { action: { label: t("encounters.open"), onClick: () => navigate(combatUrl(id)) } });
    }, "encounters.sendingFailed");
  }

  const itemLink = (ref: string, name: string) => <Link to={reference + "?" + new URLSearchParams({ ref })}>{name}</Link>;
  const numberField = (
    label: "encounters.partySize" | "encounters.partyLevel" | "encounters.count" | "encounters.hp",
    value: number, set: (value: number) => void, min: number, max: number,
  ) => <div className="encounter-stepper" role="group">
    <label>{t(label)}
      <input required type="number" min={min} max={max} value={Number.isNaN(value) ? "" : value}
        onChange={event => set(event.target.valueAsNumber)} />
    </label>
    {label !== "encounters.hp" && <>
      <IconButton icon="chevron-down" label={t("encounters.decrease")}
        disabled={value <= min} onClick={() => set(Number.isNaN(value) ? min : value - 1)} />
      <IconButton icon="chevron-up" label={t("encounters.increase")}
        disabled={value >= max} onClick={() => set(Number.isNaN(value) ? min : value + 1)} />
    </>}
  </div>;

  const difficulty = preview?.kind === "encounter" && preview.data.creature
    ? encounterDifficulty([
      { cr: preview.data.creature.cr, count: preview.data.count },
      ...extraGroups.map(({ creature, count }) => ({ cr: creature.cr, count })),
    ], preview.levels) : undefined;

  return <>
    <div className="ui-segmented" role="group" aria-label={t("encounters.title")}>
      <Button variant="ghost" icon="combat" aria-pressed={kind === "encounter"} onClick={() => setKind("encounter")}>{t("encounters.kind.encounter")}</Button>
      <Button variant="ghost" icon="gem" aria-pressed={kind === "loot"} onClick={() => setKind("loot")}>{t("encounters.kind.loot")}</Button>
    </div>
    <form onSubmit={event => {
      event.preventDefault();
      generate(kind);
    }}>
      <fieldset disabled={busy || !pcs?.data}>
        <legend>{t("encounters.party")}</legend>
        {numberField("encounters.partySize", partySize, setPartySize, 1, 80)}
        {numberField("encounters.partyLevel", partyLevel, setPartyLevel, 1, 20)}
      </fieldset>
      <fieldset disabled={busy}>
        <legend>{t("encounters.where")}</legend>
        <span>{t("tables.zone")}</span>
        <EntityPicker campaignId={campaignId} value={zoneId} types={["location"]} label={t("tables.zone")}
          onChange={id => { generatorZone.set(id); setTable(""); setPreview(undefined); setSaved(undefined); setExtraGroups([]); }} />
        {!zoneId && <p>{t("encounters.defaultZone")}</p>}
        {zoneId && !zone && <p role="status">{t("world.loading")}</p>}
        {zone?.error && <p role="alert">{zone.error}</p>}
        {zone?.data && <>
          <Chip icon="pin">{biomeLabel(zone.data.profile.biome)}</Chip>
          <Chip>{t(`world.option.${zone.data.profile.wealth}`)}</Chip>
          <label>{t("encounters.table")}
            <select value={tableId} onChange={event => setTable(event.target.value)}>
              <option value="">{t("world.none")}</option>
              {zone.data.tables.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
            </select>
          </label>
        </>}
      </fieldset>
      <fieldset disabled={busy}>
        {kind === "encounter" ? <>
        {numberField("encounters.count", count, setCount, 1, 20)}
        <details className="encounter-advanced"><summary>{t("encounters.advanced")}</summary>
        <div className="encounter-chips" role="group" aria-label={t("encounters.danger")}>
          <span>{t("encounters.danger")}</span>
          <Chip selected={!danger} onClick={() => setDanger("")}>{t("encounters.inherit")}</Chip>
          {Danger.options.map(value => <Chip key={value} selected={danger === value}
            onClick={() => setDanger(value)}>{t(`world.option.${value}`)}</Chip>)}
        </div>
        <label><input type="checkbox" checked={anyBiome} onChange={event => setAnyBiome(event.target.checked)} />{t("encounters.anyBiome")}</label>
        </details>
        </> : <label><input type="checkbox" checked={includeItem} onChange={event => setIncludeItem(event.target.checked)} />{t("encounters.includeItem")}</label>}
        <Button type="submit" variant="primary" icon="dice" disabled={!pcs?.data || Boolean(zoneId && !zone?.data)}>
          {t(kind === "encounter" ? "encounters.generate" : "encounters.loot")}
        </Button>
      </fieldset>
    </form>
    {busy && <Skeleton />}
    {pcs?.error && <p role="alert">{pcs.error}</p>}
    {error && <p role="alert">{error}</p>}
    {preview?.kind === kind && <Card key={preview.kind === "encounter" ? preview.id : preview.data.gold} headingLevel={2} className="anim-pop" aria-live="polite" icon="dice"
      title={t(preview.kind === "encounter" ? "encounters.encounterResult" : "encounters.lootResult")}>
      {!preview.data.bookAvailable && <p>{t("encounters.noBook")}</p>}
      {preview.kind === "encounter" ? <>
        <p>{t("encounters.approxCr")} {Number(preview.data.targetCr.toFixed(2))}</p>
        {preview.data.creature ? <>
          <p>{preview.data.count} × {itemLink(preview.data.creature.ref, preview.data.creature.name)} · {t("reference.cr")} {preview.data.creature.cr}</p>
          {difficulty && <Badge tone={difficulty.difficulty === "deadly" ? "danger" : difficulty.difficulty === "hard" ? "warning" : "neutral"}>
            {t(`encounters.difficulty.${difficulty.difficulty}`)} · {difficulty.adjustedXp} {t("encounters.adjustedXp")}
          </Badge>}
          {difficulty?.difficulty === "deadly" && <p role="alert" className="encounter-warning">
            <Icon name="warning" /> {t("encounters.deadlyWarning")}
          </p>}
          {!saved && <form onSubmit={event => { event.preventDefault(); send(); }}>
            <fieldset disabled={busy}>
              {numberField("encounters.count", preview.data.count, value => {
                if (Number.isInteger(value) && value >= 1 && value <= 20) {
                  setPreview({ ...preview, data: { ...preview.data, count: value } });
                }
              }, 1, 20)}
              <Button icon="dice" onClick={() => generate("encounter", true)}>{t("encounters.rerollCreature")}</Button>
              {preview.data.creature.hp === null && <p>{t("encounters.hpMissing")}</p>}
              {numberField("encounters.hp", hp, setHp, 0, 999999)}
              {preview.data.creature.hp !== null && <small>{t("encounters.hpFromStatBlock")}</small>}
              <div className="encounter-groups">
                {extraGroups.map(group => <fieldset key={group.id}>
                  <legend>{itemLink(group.creature.ref, group.creature.name)} · {t("reference.cr")} {group.creature.cr}</legend>
                  {numberField("encounters.count", group.count, value => {
                    if (Number.isInteger(value) && value >= 1 && value <= 20) editGroup(group.id, { count: value });
                  }, 1, 20)}
                  {numberField("encounters.hp", group.hp, value => editGroup(group.id, { hp: value }), 0, 999999)}
                  <Button icon="dice" onClick={() => changeGroup(group)}>{t("encounters.rerollCreature")}</Button>
                  <IconButton icon="delete" label={t("world.remove") + " " + group.creature.name}
                    onClick={() => setExtraGroups(previous => previous.filter(row => row.id !== group.id))} />
                </fieldset>)}
                <Button icon="plus" disabled={extraGroups.length >= 19} onClick={() => changeGroup()}>{t("encounters.addGroup")}</Button>
              </div>
              {party.length > 0 && <label><input type="checkbox" checked={includeParty}
                onChange={event => setIncludeParty(event.target.checked)} />{t("encounters.includeParty")}</label>}
              <Button type="submit" variant="primary">{t("encounters.send")}</Button>
            </fieldset>
          </form>}
          {saved && extraGroups.map(group => <p key={group.id}>
            {group.count} × {itemLink(group.creature.ref, group.creature.name)} · {t("reference.cr")} {group.creature.cr}
          </p>)}
          {saved && <p><Badge tone="ok">{t("encounters.sent")}</Badge> <Link to={combatUrl(saved)}>{t("encounters.open")}</Link></p>}
        </> : preview.data.bookAvailable && <p>{t("encounters.noCreature")}</p>}
      </> : <>
        <p>{t("encounters.coins")} {formatCoins(preview.data.gold * 100, getLanguage())}</p>
        {preview.data.item && <p>{itemLink(preview.data.item.ref, preview.data.item.name)}</p>}
      </>}
      {preview.data.table && <p><strong>{preview.data.table.name}</strong> · {preview.data.table.entry.text}</p>}
    </Card>}
  </>;
}
