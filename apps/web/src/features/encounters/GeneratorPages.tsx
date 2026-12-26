import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { encounterCombat, encounterDifficulty, formatCoins, type GeneratedEncounter, type GeneratedLoot } from "@dmsp/generators";
import { Danger, ROUTES, type Campaign, type EntityOf, type ZoneProfile } from "@dmsp/shared";
import { api, ApiRequestError } from "../../core/api.js";
import { getLanguage, t } from "../../core/i18n.js";
import { Badge, Button, Card, Chip, IconButton, PageHeader, Skeleton, Stepper, useToast } from "../../core/ui/index.js";
import { pcCombatant, type Encounter } from "../combat/model.js";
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
    <PageHeader title={t("nav.generators")} tabs={<nav className="ui-segmented" aria-label={t("nav.generators")}>
      {links.map(({ suffix, label }) => <Link key={suffix} className="ui-button ui-ghost"
        to={base + suffix + linkQuery} aria-current={tab === suffix ? "page" : undefined}>{label}</Link>)}
    </nav>} />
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
  return <section className="world-stack">
    <h2 className="sr-only">{t("encounters.title")}</h2>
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
      const allies = includeParty ? party.map(pcCombatant) : [];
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
  const groupRow = (creature: Creature, count: number, setCount: (value: number) => void,
    hp: number, setHp: (value: number) => void, actions: ReactNode) => <>
    <div className="encounter-creature">
      {saved && count + " × "}{itemLink(creature.ref, creature.name)}
      <small>{t("reference.cr")} {creature.cr}</small>
    </div>
    {!saved && <>
      <Stepper label={t("encounters.count")} min={1} max={20} value={count} onChange={value => {
        if (Number.isInteger(value) && value >= 1 && value <= 20) setCount(value);
      }} />
      <label className="ui-field"><span>{t("encounters.hp")}</span>
        <input required type="number" min={0} max={999999} value={Number.isNaN(hp) ? "" : hp}
          onChange={event => setHp(event.target.valueAsNumber)} />
      </label>
      <div className="world-row">{actions}</div>
    </>}
  </>;

  const difficulty = preview?.kind === "encounter" && preview.data.creature
    ? encounterDifficulty([
      { cr: preview.data.creature.cr, count: preview.data.count },
      ...extraGroups.map(({ creature, count }) => ({ cr: creature.cr, count })),
    ], preview.levels) : undefined;

  return <>
    <form onSubmit={event => {
      event.preventDefault();
      generate(kind);
    }}>
      <fieldset className="generator-bar" disabled={busy || !pcs?.data}>
        <div className="ui-segmented" role="group" aria-label={t("encounters.title")}>
          <Button variant="ghost" icon="combat" aria-pressed={kind === "encounter"} onClick={() => setKind("encounter")}>{t("encounters.kind.encounter")}</Button>
          <Button variant="ghost" icon="gem" aria-pressed={kind === "loot"} onClick={() => setKind("loot")}>{t("encounters.kind.loot")}</Button>
        </div>
        <Stepper label={t("encounters.partySize")} value={partySize} min={1} max={80} onChange={setPartySize} />
        <Stepper label={t("encounters.partyLevel")} value={partyLevel} min={1} max={20} onChange={setPartyLevel} />
        {kind === "encounter" && <Stepper label={t("encounters.count")} value={count} min={1} max={20} onChange={setCount} />}
        <div className="ui-field generator-zone">
          <span aria-hidden="true">{t("tables.zone")}</span>
          <EntityPicker campaignId={campaignId} value={zoneId} types={["location"]} label={t("tables.zone")}
            onChange={id => { generatorZone.set(id); setTable(""); setPreview(undefined); setSaved(undefined); setExtraGroups([]); }} />
        </div>
        {Boolean(zone?.data?.tables.length) && <label className="ui-field"><span>{t("encounters.table")}</span>
          <select value={tableId} onChange={event => setTable(event.target.value)}>
            <option value="">{t("world.none")}</option>
            {zone?.data?.tables.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>}
        <Button type="submit" variant="primary" icon="dice" disabled={!pcs?.data || Boolean(zoneId && !zone?.data)}>
          {t(kind === "encounter" ? "encounters.generate" : "encounters.loot")}
        </Button>
        {kind === "encounter" ? <details className="generator-more"><summary>{t("encounters.advanced")}</summary>
          <div className="generator-chips" role="group" aria-label={t("encounters.danger")}>
            <span>{t("encounters.danger")}</span>
            <Chip selected={!danger} onClick={() => setDanger("")}>{t("encounters.inherit")}</Chip>
            {Danger.options.map(value => <Chip key={value} selected={danger === value}
              onClick={() => setDanger(value)}>{t(`world.option.${value}`)}</Chip>)}
          </div>
          <label className="world-check"><input type="checkbox" checked={anyBiome} onChange={event => setAnyBiome(event.target.checked)} />{t("encounters.anyBiome")}</label>
        </details> : <label className="world-check generator-more">
          <input type="checkbox" checked={includeItem} onChange={event => setIncludeItem(event.target.checked)} />{t("encounters.includeItem")}
        </label>}
        {zone?.data && <p className="world-muted generator-more">
          {biomeLabel(zone.data.profile.biome)}, {t(`world.option.${zone.data.profile.wealth}`).toLowerCase()}
        </p>}
        {zone?.error && <p role="alert" className="generator-more">{zone.error}</p>}
      </fieldset>
    </form>
    {busy && !preview && <Skeleton />}
    {pcs?.error && <p role="alert">{pcs.error}</p>}
    {error && <p role="alert">{error}</p>}
    {preview?.kind === kind && <Card key={preview.kind === "encounter" ? preview.id : preview.data.gold} headingLevel={2}
      className="generator-result anim-pop" aria-live="polite"
      title={t(preview.kind === "encounter" ? "encounters.encounterResult" : "encounters.lootResult")}
      meta={preview.kind === "encounter" && t("encounters.approxCr") + " " + Number(preview.data.targetCr.toFixed(2))}>
      {!preview.data.bookAvailable && <p>{t("encounters.noBook")}</p>}
      {preview.kind === "encounter" ? preview.data.creature ? <form className="world-stack" onSubmit={event => { event.preventDefault(); send(); }}>
        <fieldset className="encounter-groups" disabled={busy}>
          {preview.data.creature.hp === null && !saved && <p>{t("encounters.hpMissing")}</p>}
          <div className="encounter-group">
            {groupRow(preview.data.creature, preview.data.count, value => setPreview({ ...preview, data: { ...preview.data, count: value } }), hp, setHp,
              <Button icon="dice" onClick={() => generate("encounter", true)}>{t("encounters.rerollCreature")}</Button>)}
          </div>
          {extraGroups.map(group => <div className="encounter-group" key={group.id}>
            {groupRow(group.creature, group.count, value => editGroup(group.id, { count: value }), group.hp, value => editGroup(group.id, { hp: value }), <>
              <Button icon="dice" onClick={() => changeGroup(group)}>{t("encounters.rerollCreature")}</Button>
              <IconButton icon="delete" label={t("world.remove") + " " + group.creature.name}
                onClick={() => setExtraGroups(previous => previous.filter(row => row.id !== group.id))} />
            </>)}
          </div>)}
        </fieldset>
        {difficulty && <div className="world-row">
          <Badge tone={difficulty.difficulty === "deadly" ? "danger" : difficulty.difficulty === "hard" ? "warning" : "neutral"}>
            {t(`encounters.difficulty.${difficulty.difficulty}`)}, {difficulty.adjustedXp} {t("encounters.adjustedXp")}
          </Badge>
          {difficulty.difficulty === "deadly" && <p role="alert" className="encounter-warning">{t("encounters.deadlyWarning")}</p>}
        </div>}
        {saved ? <p>{t("encounters.sent")} <Link to={combatUrl(saved)}>{t("encounters.open")}</Link></p> : <div className="world-row">
          <Button type="submit" variant="primary" disabled={busy}>{t("encounters.send")}</Button>
          <Button icon="plus" disabled={busy || extraGroups.length >= 19} onClick={() => changeGroup()}>{t("encounters.addGroup")}</Button>
          {party.length > 0 && <label className="world-check"><input type="checkbox" checked={includeParty} disabled={busy}
            onChange={event => setIncludeParty(event.target.checked)} />{t("encounters.includeParty")}</label>}
        </div>}
      </form> : preview.data.bookAvailable && <p>{t("encounters.noCreature")}</p> : <>
        <p className="generator-answer">{formatCoins(preview.data.gold * 100, getLanguage())}</p>
        {preview.data.item && <p>{itemLink(preview.data.item.ref, preview.data.item.name)}</p>}
      </>}
      {preview.data.table && <p><strong>{preview.data.table.name}</strong>: {preview.data.table.entry.text}</p>}
    </Card>}
  </>;
}
