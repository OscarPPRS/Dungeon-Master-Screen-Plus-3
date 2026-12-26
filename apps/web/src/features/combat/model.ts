import type { Ability, EntityOf, SyncFields } from "@dmsp/shared";

export interface Condition {
  id: string;
  name: string;
  turns: number | null;
  kind?: string;
  expiresOn?: { combatantId: string; at: "start" | "end"; round: number };
}

/** The DM's combat reference copy of a PC, taken from the PC record when it joins (never live resources). */
export interface PcSheet {
  initiativeBonus?: number;
  speed?: string;
  passivePerception?: number;
  spellSaveDc?: number;
  saves?: Partial<Record<Ability, number>>;
  notes?: string;
}

/**
 * A monster's limited ability: "recharge" (max 1, back on a d6 ≥ `recharge` at the start of its turn),
 * "uses" (X/day or per rest) or "slot" (spell slots of `level`). `used` counts spent uses.
 */
export interface Resource {
  id: string;
  name: string;
  kind: "recharge" | "uses" | "slot";
  max: number;
  used: number;
  recharge?: number;
  level?: number;
  lastRoll?: number;
}

export type Side = "enemy" | "ally" | "neutral";

export interface Combatant {
  id: string;
  name: string;
  initiative: number;
  /** A 0 that was really rolled or typed; without it, 0 means "no initiative yet". */
  rolled?: boolean;
  hp: number;
  maxHp: number;
  ref?: string;
  /** Campaign monster entity this combatant was created from. */
  entityId?: string;
  sheet?: PcSheet;
  kind?: "pc" | "monster" | "lair";
  order?: number;
  ac?: number;
  dexMod?: number;
  xp?: number;
  tempHp?: number;
  defeated?: boolean;
  deathSaves?: { successes: number; failures: number };
  legendary?: { max: number; used: number };
  reactionUsed?: boolean;
  /** `checks`: pending Constitution save DCs, one per damage source, oldest first. `dc`: the older single reminder. */
  concentration?: { spell: string; dc?: number; checks?: number[] };
  /** Allies fight beside the party: they never count toward difficulty or XP. Default: PCs ally, others enemy. */
  side?: Side;
  /** A prepared reinforcement: out of the initiative order until it enters. */
  waiting?: boolean;
  /** Shared by copies that roll one initiative and act consecutively. */
  group?: string;
  /** The DM's short note (reskins, tactics). */
  note?: string;
  resources?: Resource[];
  conditions: Condition[];
}

export interface Encounter extends SyncFields {
  campaignId: string;
  name: string;
  combatants: Combatant[];
  round: number;
  activeId: string | null;
  acted: string[];
  finished: boolean;
  log?: { id?: string; at: string; text: string }[];
}

// Equal initiatives keep roster insertion order, including across reloads.
function bySlot(a: Combatant, b: Combatant) {
  return b.initiative - a.initiative || Number(a.kind === "lair") - Number(b.kind === "lair") || (a.order ?? 0) - (b.order ?? 0);
}

/** Display and turn order: the defeated sink to the end and waiting reinforcements are left out. */
export function initiativeOrder(combatants: Combatant[]) {
  return combatants.filter(row => !row.waiting).sort((a, b) => Number(isDefeated(a)) - Number(isDefeated(b)) || bySlot(a, b));
}

/** Whether `id`'s place in the round comes before `activeId`'s, by score alone (defeated and waiting keep their place). */
function slotBefore(combatants: Combatant[], id: string, activeId: string) {
  const slots = [...combatants].sort(bySlot).map(row => row.id);
  return slots.indexOf(id) < slots.indexOf(activeId);
}

export function isDefeated(row: Combatant) {
  return row.defeated ?? (row.kind === "pc" ? (row.deathSaves?.failures ?? 0) >= 3 : row.kind !== "lair" && row.hp === 0);
}

function expiry(row: Combatant, combatantId: string | null, at: "start" | "end", round: number) {
  return row.conditions.filter(({ expiresOn }) =>
    !expiresOn || expiresOn.combatantId !== combatantId || expiresOn.at !== at || expiresOn.round > round);
}

/** The condition's deadline went by without its source taking that turn (defeated, held back or gone). */
function lapsed({ expiresOn }: Condition, combatants: Combatant[], activeId: string, round: number) {
  if (!expiresOn || expiresOn.round > round) return false;
  if (expiresOn.round < round) return true;
  const source = combatants.find(row => row.id === expiresOn.combatantId);
  return !!source && (!!source.waiting || isDefeated(source)) && slotBefore(combatants, source.id, activeId);
}

export function sideOf(row: Combatant): Side {
  return row.side ?? (row.kind === "pc" ? "ally" : "enemy");
}

type HpState = "healthy" | "bloodied" | "down" | "defeated";

/** Bloodied at half HP or less; PCs at 0 are "down" (dying or stable), never dead by HP alone. */
export function hpState(row: Combatant): HpState {
  if (row.kind === "lair") return "healthy";
  if (isDefeated(row)) return "defeated";
  if (!tracksHp(row) || row.maxHp <= 0) return "healthy";
  if (row.hp === 0) return row.kind === "pc" ? "down" : "defeated";
  return row.hp * 2 <= row.maxHp ? "bloodied" : "healthy";
}

function rollDie(sides: number, roll = Math.random) {
  return 1 + Math.floor(roll() * sides);
}

/** Rolls a spent recharge ability: available again on d6 ≥ its threshold. */
export function rollRecharge(resource: Resource, roll = Math.random): Resource {
  if (resource.kind !== "recharge" || resource.used < resource.max) return resource;
  const lastRoll = rollDie(6, roll);
  return { ...resource, lastRoll, used: lastRoll >= (resource.recharge ?? 6) ? 0 : resource.used };
}

/** Recharge rolls made for the combatant whose turn starts (spent abilities only). */
function startTurnRecharge(row: Combatant, roll = Math.random): Combatant {
  if (!row.resources?.some(entry => entry.kind === "recharge" && entry.used >= entry.max)) return row;
  return { ...row, resources: row.resources.map(entry => rollRecharge(entry, roll)) };
}

export function nextTurn(encounter: Encounter, roll = Math.random): Encounter {
  const { activeId, combatants, acted, round } = encounter;
  if (encounter.finished || !combatants.length) return encounter;
  const roster = combatants.map(row => ({
    ...row,
    conditions: expiry(row, activeId, "end", round).flatMap(condition => {
      if (row.id !== activeId || condition.turns === null || condition.expiresOn) return [condition];
      return condition.turns > 1 ? [{ ...condition, turns: condition.turns - 1 }] : [];
    }),
  }));
  const completed = activeId ? [...acted, activeId] : acted;
  return selectTurn({ ...encounter, combatants: roster }, completed, roll);
}

function selectTurn(encounter: Encounter, acted: string[], roll = Math.random): Encounter {
  const order = initiativeOrder(encounter.combatants).filter(row => !isDefeated(row));
  if (!order.length) return { ...encounter, activeId: null, acted: [] };
  const next = encounter.round ? order.find(row => !acted.includes(row.id)) : undefined;
  const round = next ? encounter.round : encounter.round + 1;
  const activeId = (next ?? order[0])!.id;
  return { ...encounter, round, activeId, acted: next ? acted : [], combatants: encounter.combatants.map(row => ({
    ...row,
    conditions: expiry(row, activeId, "start", round).filter(effect => !lapsed(effect, encounter.combatants, activeId, round)),
    ...(row.id === activeId ? {
      ...(row.reactionUsed && { reactionUsed: false }),
      ...(row.legendary && { legendary: { ...row.legendary, used: 0 } }),
      ...(row.resources && { resources: startTurnRecharge(row, roll).resources }),
    } : {}),
  })) };
}

/** Conditions timed by a combatant that leaves end when the next one in the order starts its turn. */
function handOverConditions(encounter: Encounter, id: string): Combatant[] {
  const slots = [...encounter.combatants].sort(bySlot);
  const index = slots.findIndex(row => row.id === id);
  const stays = (row: Combatant) => row.id !== id && !row.waiting && !isDefeated(row);
  const later = slots.slice(index + 1).find(stays);
  const heir = later ?? slots.find(stays);
  const rows = encounter.combatants.filter(row => row.id !== id);
  if (!heir) return rows;
  return rows.map(row => row.conditions.some(effect => effect.expiresOn?.combatantId === id) ? { ...row,
    conditions: row.conditions.map(effect => effect.expiresOn?.combatantId === id ? { ...effect, expiresOn: {
      combatantId: heir.id, at: "start" as const, round: effect.expiresOn.round + (later ? 0 : 1),
    } } : effect) } : row);
}

export function removeCombatant(encounter: Encounter, id: string): Encounter {
  const combatants = handOverConditions(encounter, id);
  const acted = encounter.acted.filter(row => row !== id);
  const updated = { ...encounter, combatants, acted };
  if (!combatants.length) return { ...updated, activeId: null, acted: [] };
  return encounter.activeId === id ? selectTurn(updated, acted) : updated;
}

/** The `order` that places a newcomer after everyone it ties with, even when the DM rearranged the tie. */
function lastOrder(combatants: Combatant[]) {
  return combatants.reduce((max, row) => Math.max(max, (row.order ?? 0) + 1), 0);
}

/** Newcomers whose place in the running round has gone by wait for the next one; nobody is skipped or repeated. */
function seatNewcomers(encounter: Encounter, ids: readonly string[]): Encounter {
  const { round, finished, activeId, acted, combatants } = encounter;
  if (!round || finished || !activeId) return encounter;
  const passed = ids.filter(id => !acted.includes(id) && slotBefore(combatants, id, activeId));
  return passed.length ? { ...encounter, acted: [...acted, ...passed] } : encounter;
}

export function addCombatant(encounter: Encounter, row: Combatant): Encounter {
  const arranged = encounter.combatants.some(item => item.order !== undefined);
  const added = arranged ? { ...row, order: lastOrder(encounter.combatants) } : row;
  const next = { ...encounter, combatants: [...encounter.combatants, added] };
  if (row.waiting) return next;
  if (encounter.round && !encounter.finished && !encounter.activeId && !isDefeated(row)) return { ...next, activeId: row.id };
  return seatNewcomers(next, [row.id]);
}

/** Whether a combatant still has no initiative: a plain 0 that nobody rolled or typed. */
export function needsInitiative(row: Combatant) {
  return row.initiative === 0 && !row.rolled;
}

/** A known score, marked as such when it is 0. */
function scored(initiative: number): Pick<Combatant, "initiative" | "rolled"> {
  return { initiative, rolled: initiative === 0 ? true : undefined };
}

/** Sets a score; grouped copies move together so they keep acting consecutively. */
export function setInitiative(encounter: Encounter, id: string, initiative: number): Encounter {
  const group = encounter.combatants.find(row => row.id === id)?.group;
  return { ...encounter, combatants: encounter.combatants.map(row =>
    row.id === id || (group && row.group === group && !row.waiting) ? { ...row, ...scored(initiative) } : row) };
}

/**
 * Reorders active combatants by moving `fromId` to `toId`'s position, preserving waiting reinforcements.
 * When the initiative score changes and `fromId` belongs to a group, active group mates move together
 * and share the new initiative score.
 */
export function reorderCombatants(encounter: Encounter, fromId: string, toId: string): Encounter {
  const current = initiativeOrder(encounter.combatants);
  const start = current.findIndex(item => item.id === fromId);
  const end = current.findIndex(item => item.id === toId);
  if (start < 0 || end < 0 || start === end) return encounter;
  const row = current[start]!;
  const target = current[end]!;
  if (isDefeated(row) !== isDefeated(target) || row.kind === "lair" || target.kind === "lair") return encounter;

  const scoreChanged = row.initiative !== target.initiative;
  const moveGroup = scoreChanged && !!row.group && target.group !== row.group;
  const movingIds = new Set(
    moveGroup
      ? current.filter(item => item.group === row.group && isDefeated(item) === isDefeated(row)).map(item => item.id)
      : [row.id],
  );
  const moving = current.filter(item => movingIds.has(item.id));
  const rest = current.filter(item => !movingIds.has(item.id));
  const targetIndex = rest.findIndex(item => item.id === toId);
  if (targetIndex < 0) return encounter;
  const insertAt = start < end ? targetIndex + 1 : targetIndex;
  const arranged = [...rest.slice(0, insertAt), ...moving, ...rest.slice(insertAt)].map((item, order) => ({ ...item, order }));
  const waiting = encounter.combatants.filter(item => item.waiting);
  const reordered: Encounter = { ...encounter, combatants: [...arranged, ...waiting] };
  return scoreChanged ? setInitiative(reordered, row.id, target.initiative) : reordered;
}

/** Rolls monster initiative: one d20 per group, one per ungrouped creature. Waiting reinforcements roll when they enter. */
export function rollMonsterInitiative(encounter: Encounter, roll = Math.random): Encounter {
  const groups = new Map<string, number>();
  return { ...encounter, combatants: encounter.combatants.map(row => {
    if (row.kind === "pc" || row.kind === "lair" || row.waiting) return row;
    if (!row.group) return { ...row, ...scored(rollInitiative(row.dexMod, roll)) };
    if (!groups.has(row.group)) groups.set(row.group, rollInitiative(row.dexMod, roll));
    return { ...row, ...scored(groups.get(row.group)!) };
  }) };
}

/**
 * Brings waiting reinforcements in with a fresh initiative (one per group). Mid-round, a newcomer whose
 * score has already passed waits for the next round instead of jumping the queue.
 */
export function enterCombat(encounter: Encounter, ids: readonly string[], roll = Math.random): Encounter {
  const entering = new Set(ids.filter(id => encounter.combatants.some(row => row.id === id && row.waiting)));
  if (!entering.size) return encounter;
  const groups = new Map<string, number>();
  let order = lastOrder(encounter.combatants);
  const combatants = encounter.combatants.map(row => {
    if (!entering.has(row.id)) return row;
    const { waiting: _, ...rest } = row;
    let initiative = rollInitiative(row.dexMod, roll);
    if (row.group) {
      if (!groups.has(row.group)) groups.set(row.group, initiative);
      initiative = groups.get(row.group)!;
    }
    return { ...rest, ...scored(initiative), order: order++ };
  });
  const next = { ...encounter, combatants };
  if (!encounter.round || encounter.finished) return next;
  if (!encounter.activeId) {
    const first = initiativeOrder(combatants).find(row => entering.has(row.id) && !isDefeated(row));
    return first ? { ...next, activeId: first.id } : next;
  }
  return seatNewcomers(next, [...entering]);
}

/** Holds a combatant back as a reinforcement (never the one whose turn it is). */
export function holdBack(encounter: Encounter, id: string): Encounter {
  if (encounter.activeId === id) return encounter;
  return { ...encounter, acted: encounter.acted.filter(entry => entry !== id),
    combatants: encounter.combatants.map(row => row.id === id && row.kind !== "lair" ? { ...row, waiting: true } : row) };
}

export function tracksHp(row: Combatant) {
  return row.kind !== "pc" || row.maxHp > 0;
}

export function adjustHp(row: Combatant, delta: number): Combatant {
  if (!tracksHp(row)) return row;
  const damage = Math.max(0, -delta);
  const absorbed = Math.min(row.tempHp ?? 0, damage);
  const hp = Math.max(0, Math.min(row.maxHp, row.hp + delta + absorbed));
  return {
    ...row,
    hp,
    ...(row.tempHp !== undefined && { tempHp: row.tempHp - absorbed }),
    ...(hp > 0 && delta > 0 && { defeated: false, ...(row.deathSaves && { deathSaves: { successes: 0, failures: 0 } }) }),
    ...(hp === 0 && row.kind !== "pc" && row.kind !== "lair" && { defeated: true }),
    ...(row.concentration && damage > 0 && {
      concentration: hp === 0 ? undefined : { spell: row.concentration.spell,
        checks: [...pendingSaves(row), concentrationDc(damage)].slice(-20) },
    }),
  };
}

export type ConditionDuration = "round" | "source" | "manual";

/**
 * "round": until the start of the source's next turn. "source": until the end of the source's next turn.
 * The source is the creature whose turn it is (or the target itself before combat starts).
 */
export function addCondition(row: Combatant, encounter: Pick<Encounter, "activeId" | "round">, condition: Condition,
  duration: ConditionDuration): Combatant {
  if (row.conditions.length >= 30) return row;
  const source = encounter.activeId ?? row.id;
  const at = duration === "source" ? "end" as const : "start" as const;
  const round = encounter.round === 0 ? (at === "start" ? 2 : 1) : encounter.round + 1;
  const expiresOn = duration === "manual" ? undefined : { combatantId: source, at, round };
  return { ...row, ...(incapacitates(condition) && { concentration: undefined }),
    conditions: [...row.conditions, { ...condition, ...(expiresOn && { expiresOn }) }] };
}

/** 2014: these conditions include being incapacitated, which ends concentration. */
function incapacitates(condition: Condition) {
  return ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"].includes(condition.kind ?? "");
}

export function setHp(row: Combatant, points: number): Combatant {
  const hp = Math.max(0, Math.min(row.maxHp, points));
  return {
    ...row, hp,
    ...(hp === 0 && { concentration: undefined }),
    ...(row.kind !== "pc" && row.kind !== "lair" && { defeated: hp === 0 }),
    ...(hp > 0 && { defeated: false, ...(row.deathSaves && { deathSaves: { successes: 0, failures: 0 } }) }),
  };
}

/** 2014: DC 10 or half the damage, whichever is higher, with no upper cap. */
export function concentrationDc(damage: number) {
  return Math.max(10, Math.floor(damage / 2));
}

/** DCs of the concentration saves still to be made, oldest first. */
export function pendingSaves(row: Pick<Combatant, "concentration">): number[] {
  return row.concentration?.checks ?? (row.concentration?.dc ? [row.concentration.dc] : []);
}

/** Settles the oldest pending save: kept leaves the rest pending, lost ends concentration. */
export function resolveSave(row: Combatant, kept: boolean): Combatant {
  if (!row.concentration || !kept) return { ...row, concentration: undefined };
  const checks = pendingSaves(row).slice(1);
  return { ...row, concentration: { spell: row.concentration.spell, ...(checks.length && { checks }) } };
}

/** Names of those whose concentration the rules just ended (0 HP or incapacitated), not the DM by hand. */
export function concentrationEnded(before: Encounter, after: Encounter) {
  return after.combatants.filter(row => {
    const prior = before.combatants.find(item => item.id === row.id);
    return prior?.concentration && !row.concentration && ((row.hp === 0 && prior.hp > 0) ||
      row.conditions.some(effect => incapacitates(effect) && !prior.conditions.some(item => item.id === effect.id)));
  }).map(row => row.name);
}

/** Elapsed in-game combat time in seconds (6 seconds per round). */
export function combatSeconds(round: number) {
  return Math.max(0, Math.floor(round)) * 6;
}

/** Extracts exhaustion level (1–6) from a condition's kind (`"exhaustion"` → 1, `"exhaustion:N"` → N). */
export function conditionExhaustionLevel(effect: Pick<Condition, "kind">): number | undefined {
  if (effect.kind === "exhaustion") return 1;
  const match = /^exhaustion:([1-6])$/.exec(effect.kind ?? "");
  return match ? Number(match[1]) : undefined;
}

/** Current exhaustion level (0–6) across a combatant's conditions. */
export function exhaustionLevel(conditions: readonly Condition[]): number {
  return conditions.reduce((max, effect) => Math.max(max, conditionExhaustionLevel(effect) ?? 0), 0);
}

/** Sets exhaustion level (0 clears it, 1–6 stores a schema-compatible `exhaustion:<level>` condition). */
export function setExhaustion(
  row: Combatant,
  level: number,
  newId: () => string,
  label: (lvl: number) => string,
): Combatant {
  const clamped = Math.max(0, Math.min(6, Math.floor(level)));
  const existing = row.conditions.find(effect => conditionExhaustionLevel(effect) !== undefined);
  const rest = row.conditions.filter(effect => conditionExhaustionLevel(effect) === undefined);
  if (clamped === 0) return existing ? { ...row, conditions: rest } : row;
  if (!existing && rest.length >= 30) return row;
  const condition: Condition = {
    id: existing?.id ?? newId(),
    name: label(clamped).slice(0, 120),
    kind: `exhaustion:${clamped}`,
    turns: null,
  };
  return { ...row, conditions: [...rest, condition] };
}

/** Clones an encounter into a fresh prepared encounter (full HP, fresh IDs, cleared round/conditions/state). */
export function duplicateEncounter(
  source: Encounter,
  name: string,
  fresh: () => SyncFields,
  newId: () => string,
): Encounter {
  const groups = new Map<string, string>();
  const combatants: Combatant[] = source.combatants.map(row => {
    const group = row.group ? (groups.get(row.group) ?? (() => {
      const id = newId();
      groups.set(row.group!, id);
      return id;
    })()) : undefined;
    const resources = row.resources?.length
      ? row.resources.map(({ lastRoll: _, ...entry }) => ({ ...entry, used: 0 }))
      : undefined;
    const {
      tempHp: _tempHp,
      defeated: _defeated,
      deathSaves: _deathSaves,
      reactionUsed: _reactionUsed,
      concentration: _concentration,
      legendary,
      group: _group,
      resources: _resources,
      ...base
    } = row;
    return {
      ...base,
      id: newId(),
      hp: row.maxHp,
      conditions: [],
      ...(row.kind === "monster" && row.maxHp === 0 && { defeated: false }),
      ...(legendary && { legendary: { max: legendary.max, used: 0 } }),
      ...(group && { group }),
      ...(resources && { resources }),
    };
  });
  return {
    ...fresh(),
    campaignId: source.campaignId,
    name: name.trim().slice(0, 120) || source.name,
    combatants,
    round: 0,
    activeId: null,
    acted: [],
    finished: false,
  };
}

export function applyHp(encounter: Encounter, ids: readonly string[], delta: number): Encounter {
  return { ...encounter, combatants: encounter.combatants.map(row => ids.includes(row.id) ? adjustHp(row, delta) : row) };
}

/** XP goes for defeated enemies and neutrals that entered the fight; allies never award XP. */
export function combatSummary(encounter: Encounter, activePcCount: number) {
  const defeated = encounter.combatants.filter(row => row.kind !== "pc" && row.kind !== "lair" && !row.waiting &&
    sideOf(row) !== "ally" && isDefeated(row));
  const xp = defeated.reduce((sum, row) => sum + (row.xp ?? 0), 0);
  return { defeated, xp, perPc: activePcCount ? Math.floor(xp / activePcCount) : undefined, rounds: encounter.round };
}

export function referenceHp(raw: unknown) {
  if (!raw || typeof raw !== "object" || !("hp" in raw)) return undefined;
  const hp = raw.hp;
  if (!hp || typeof hp !== "object" || !("average" in hp)) return undefined;
  const average = hp.average;
  if (typeof average === "number" && Number.isInteger(average) && average >= 0 && average <= 999999) return average;
}

export function rollInitiative(dexMod = 0, roll = Math.random) {
  return 1 + Math.floor(roll() * 20) + dexMod;
}

const xpByCr: Record<string, number> = {
  "0": 10, "1/8": 25, "1/4": 50, "1/2": 100, "1": 200, "2": 450, "3": 700, "4": 1100, "5": 1800,
  "6": 2300, "7": 2900, "8": 3900, "9": 5000, "10": 5900, "11": 7200, "12": 8400, "13": 10000,
  "14": 11500, "15": 13000, "16": 15000, "17": 18000, "18": 20000, "19": 22000, "20": 25000,
  "21": 33000, "22": 41000, "23": 50000, "24": 62000, "25": 75000, "26": 90000, "27": 105000,
  "28": 120000, "29": 135000, "30": 155000,
};

/** XP of the enemies the party faces (reinforcements included, allies and neutrals left out), for the difficulty budget. */
export function enemyXp(encounter: Pick<Encounter, "combatants">) {
  return encounter.combatants.filter(row => row.kind !== "pc" && row.kind !== "lair" && sideOf(row) === "enemy")
    .map(row => row.xp ?? 0);
}

const RESOURCE_LIMIT = 30;
const tagText = (value: string) => value.replace(/\{@\w+\s*([^}|]*)[^}]*\}/g, "$1").replace(/\s+/g, " ").trim();

/** "Fire Breath {@recharge 5}" → recharge 5; "Teleport (3/Day)" → 3 uses. */
function parseNamed(name: string): Omit<Resource, "id"> | undefined {
  const recharge = /\{@recharge\s*(\d)?\}|\(recharge (\d)(?:\s*[–-]\s*6)?\)/i.exec(name);
  const daily = /\((\d+)\/day(?: each)?\)/i.exec(name);
  const rest = /\(recharges? after a (?:short or long|long) rest\)/i.exec(name);
  const clean = (pattern: RegExpExecArray) => tagText(name.replace(pattern[0], "")).slice(0, 120);
  if (recharge) {
    const value = Number(recharge[1] ?? recharge[2] ?? 6);
    return { name: clean(recharge), kind: "recharge", max: 1, used: 0, recharge: Math.min(6, Math.max(2, value)) };
  }
  if (daily) return { name: clean(daily), kind: "uses", max: Math.min(20, Math.max(1, Number(daily[1]))), used: 0 };
  if (rest) return { name: clean(rest), kind: "uses", max: 1, used: 0 };
}

const spellName = (value: unknown) =>
  typeof value === "string" ? tagText(value) : value && typeof value === "object" && typeof Reflect.get(value, "entry") === "string"
    ? tagText(Reflect.get(value, "entry") as string) : "";

/**
 * Limited abilities from a 5e.tools stat block: recharge and X/Day actions or traits,
 * innate X/day spells (shared or "each") and spell slots per level.
 */
export function referenceResources(raw: unknown): Omit<Resource, "id">[] {
  if (!raw || typeof raw !== "object") return [];
  const data = raw as Record<string, unknown>;
  const found: Omit<Resource, "id">[] = [];
  for (const key of ["trait", "action", "bonus", "reaction", "legendary", "mythic"]) {
    const list = data[key];
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      const name = entry && typeof entry === "object" ? Reflect.get(entry, "name") : undefined;
      const parsed = typeof name === "string" ? parseNamed(name) : undefined;
      if (parsed?.name) found.push(parsed);
    }
  }
  for (const casting of Array.isArray(data.spellcasting) ? data.spellcasting : []) {
    if (!casting || typeof casting !== "object") continue;
    const title = tagText(String(Reflect.get(casting, "name") ?? "")).slice(0, 80) || "Spellcasting";
    const daily = Reflect.get(casting, "daily");
    if (daily && typeof daily === "object") {
      for (const [key, spells] of Object.entries(daily as Record<string, unknown>)) {
        const match = /^(\d+)(e?)$/.exec(key);
        if (!match || !Array.isArray(spells)) continue;
        const max = Math.min(20, Math.max(1, Number(match[1])));
        const names = spells.map(spellName).filter(Boolean);
        if (match[2]) names.forEach(name => found.push({ name: name.slice(0, 120), kind: "uses", max, used: 0 }));
        else if (names.length) found.push({ name: names.join(", ").slice(0, 120), kind: "uses", max, used: 0 });
      }
    }
    const levels = Reflect.get(casting, "spells");
    if (levels && typeof levels === "object") {
      for (const [level, entry] of Object.entries(levels as Record<string, unknown>)) {
        const slots = entry && typeof entry === "object" ? Reflect.get(entry, "slots") : undefined;
        const number = Number(level);
        if (number >= 1 && number <= 9 && typeof slots === "number" && Number.isInteger(slots) && slots > 0) {
          found.push({ name: title, kind: "slot", level: number, max: Math.min(20, slots), used: 0 });
        }
      }
    }
  }
  return found.slice(0, RESOURCE_LIMIT);
}

/** Fresh copies of template resources for one combatant (ids unique within it). */
function freshResources(resources: readonly Omit<Resource, "id">[] | undefined) {
  return resources?.length
    ? resources.slice(0, RESOURCE_LIMIT).map(({ lastRoll: _, ...entry }, index) => ({ ...entry, used: 0, id: "r" + index }))
    : undefined;
}

export function referenceStats(raw: unknown): Pick<Combatant, "dexMod" | "ac" | "xp" | "legendary"> {
  if (!raw || typeof raw !== "object") return {};
  const data = raw as Record<string, unknown>;
  const dex = data.dex;
  const firstAc = Array.isArray(data.ac) ? data.ac[0] : data.ac;
  const ac = typeof firstAc === "object" && firstAc ? Reflect.get(firstAc, "ac") : firstAc;
  const cr = typeof data.cr === "object" && data.cr ? Reflect.get(data.cr, "cr") : data.cr;
  const actions = data.legendaryActions ?? (Array.isArray(data.legendary) && data.legendary.length ? 3 : undefined);
  return {
    ...(typeof dex === "number" && Number.isInteger(dex) && dex >= 0 && dex <= 40 && { dexMod: Math.floor((dex - 10) / 2) }),
    ...(typeof ac === "number" && Number.isInteger(ac) && ac >= 0 && ac <= 999999 && { ac }),
    ...(typeof cr === "number" || typeof cr === "string" ? { xp: xpByCr[String(cr)] } : {}),
    ...(typeof actions === "number" && Number.isInteger(actions) && actions > 0 && actions <= 20 &&
      { legendary: { max: actions, used: 0 } }),
  };
}

export const ROSTER_LIMIT = 100;

/** Adds rows in order and stops at the roster limit. */
export function addCombatants(encounter: Encounter, rows: readonly Combatant[]): Encounter {
  return rows.slice(0, Math.max(0, ROSTER_LIMIT - encounter.combatants.length)).reduce(addCombatant, encounter);
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Names for `quantity` new copies of `base`: "Goblin" alone, or "Goblin 1..N".
 * Numbering continues after copies already in the roster (a bare "Goblin" counts as 1).
 */
export function numberedNames(existing: readonly Pick<Combatant, "name">[], base: string, quantity: number, limit = 120) {
  const name = base.trim().slice(0, limit);
  const pattern = new RegExp("^" + escapeRegExp(name) + "(?: (\\d+))?$", "i");
  const highest = existing.reduce((max, row) => {
    const match = pattern.exec(row.name.trim());
    return match ? Math.max(max, match[1] ? Number(match[1]) : 1) : max;
  }, 0);
  if (!highest && quantity === 1) return [name];
  return Array.from({ length: quantity }, (_, index) => {
    const suffix = " " + (highest + index + 1);
    return name.slice(0, limit - suffix.length) + suffix;
  });
}

/** Rolls "2d6 + 4"-style expressions; undefined when the formula is not plain dice plus a modifier. */
export function rollDice(formula: string, roll = Math.random) {
  const terms = formula.replace(/\s+/g, "").match(/^(\d*)d(\d+)((?:[+-]\d+)*)$/i);
  if (!terms) return undefined;
  const count = Number(terms[1] || 1);
  const sides = Number(terms[2]);
  if (count > 100 || sides < 1 || sides > 1000) return undefined;
  const modifier = (terms[3]!.match(/[+-]\d+/g) ?? []).reduce((sum, value) => sum + Number(value), 0);
  let total = modifier;
  for (let index = 0; index < count; index++) total += 1 + Math.floor(roll() * sides);
  return total;
}

function referenceHpFormula(raw: unknown) {
  if (!raw || typeof raw !== "object" || !("hp" in raw)) return undefined;
  const hp = raw.hp;
  if (!hp || typeof hp !== "object" || !("formula" in hp)) return undefined;
  return typeof hp.formula === "string" ? hp.formula : undefined;
}

export interface CreatureTemplate {
  name: string;
  ref?: string;
  entityId?: string;
  hp?: number;
  hpFormula?: string;
  stats: Pick<Combatant, "dexMod" | "ac" | "xp" | "legendary">;
  resources?: Omit<Resource, "id">[];
}

/** A template from a 5e.tools-shaped stat block (book record or campaign monster). */
export function creatureTemplate(name: string, raw: unknown, links: Pick<CreatureTemplate, "ref" | "entityId"> = {}): CreatureTemplate {
  const resources = referenceResources(raw);
  return { name, ...links, hp: referenceHp(raw), hpFormula: referenceHpFormula(raw), stats: referenceStats(raw),
    ...(resources.length > 0 && { resources }) };
}

/** A template copied from a combatant already in the roster ("one more goblin"). */
export function combatantTemplate(row: Combatant): CreatureTemplate {
  const base = row.name.replace(/ \d+$/, "");
  return { name: base, ref: row.ref, entityId: row.entityId, hp: row.maxHp,
    stats: { dexMod: row.dexMod, ac: row.ac, xp: row.xp, legendary: row.legendary && { max: row.legendary.max, used: 0 } },
    ...(!!row.resources?.length && { resources: row.resources.map(({ id: _, ...entry }) => entry) }) };
}

interface CreatureOptions {
  newId: () => string;
  roll?: () => number;
  rollHp?: boolean;
  /** One initiative for all copies (they act consecutively). */
  groupInitiative?: boolean;
  /** Add as waiting reinforcements, out of the order until they enter. */
  waiting?: boolean;
}

/** Ready-to-add monsters: numbered names, average (or rolled) HP and rolled initiative (one per creature or per group). */
export function creatureCombatants(template: CreatureTemplate, existing: readonly Combatant[], quantity: number,
  { newId, roll = Math.random, rollHp = false, groupInitiative = false, waiting = false }: CreatureOptions): Combatant[] {
  const room = Math.max(0, Math.min(quantity, ROSTER_LIMIT - existing.length));
  const group = groupInitiative && room > 1 ? newId() : undefined;
  const shared = group ? rollInitiative(template.stats.dexMod, roll) : undefined;
  return numberedNames(existing, template.name, room).map(name => {
    const rolled = rollHp && template.hpFormula ? rollDice(template.hpFormula, roll) : undefined;
    const maxHp = Math.min(999999, Math.max(rolled === undefined ? 0 : 1, rolled ?? template.hp ?? 0));
    const stats = Object.fromEntries(Object.entries(template.stats).filter(([, value]) => value !== undefined));
    const resources = freshResources(template.resources);
    return {
      id: newId(), name, kind: "monster" as const, ...scored(shared ?? rollInitiative(template.stats.dexMod, roll)),
      ...(group && { group }), ...(waiting && { waiting: true }), ...(resources && { resources }),
      // Unknown HP (no average in the stat block): keep it in the fight at 0 / 0 until the DM sets it.
      hp: maxHp, maxHp, ...(maxHp === 0 && { defeated: false }), conditions: [], ...stats,
      ...(template.ref && { ref: template.ref }), ...(template.entityId && { entityId: template.entityId }),
    };
  });
}

/** The combat sheet copied from a PC record; undefined when the DM recorded none of it. */
export function pcSheet(data: EntityOf<"pc">["data"]): PcSheet | undefined {
  const saves = Object.fromEntries(Object.entries(data.saves ?? {}).filter(([, value]) => typeof value === "number"));
  const notes = data.combatNotes?.trim();
  const speed = data.speed?.trim();
  const sheet: PcSheet = {
    ...(data.initiativeBonus !== undefined && { initiativeBonus: data.initiativeBonus }),
    ...(speed && { speed }),
    ...(data.passives?.perception !== undefined && { passivePerception: data.passives.perception }),
    ...(data.spellSaveDc !== undefined && { spellSaveDc: data.spellSaveDc }),
    ...(Object.keys(saves).length > 0 && { saves }),
    ...(notes && { notes }),
  };
  return Object.keys(sheet).length ? sheet : undefined;
}

/** PCs join with initiative 0 (players roll their own); HP is optional and informational. */
export function pcCombatant(pc: Pick<EntityOf<"pc">, "id" | "name" | "data">): Combatant {
  const sheet = pcSheet(pc.data);
  return {
    id: pc.id, name: pc.name.trim().slice(0, 120) || pc.id, kind: "pc", initiative: 0,
    hp: pc.data.maxHp ?? 0, maxHp: pc.data.maxHp ?? 0,
    ...(pc.data.ac !== undefined && { ac: pc.data.ac }), ...(sheet && { sheet }), conditions: [],
  };
}

/** Rolls d20 + initiative bonus for PCs without a score. */
export function rollMissingPcInitiative(encounter: Encounter, roll = Math.random): Encounter {
  if (!encounter.combatants.some(row => row.kind === "pc" && needsInitiative(row))) return encounter;
  return { ...encounter, combatants: encounter.combatants.map(row => row.kind === "pc" && needsInitiative(row) && !isDefeated(row)
    ? { ...row, ...scored(rollInitiative(row.sheet?.initiativeBonus ?? row.dexMod ?? 0, roll)) } : row) };
}

/**
 * One-tap start of a prepared combat (from the session at the table). Rolls monster initiative unless the DM
 * already set some; when PCs still lack initiative it stops there so the DM can enter the players' rolls.
 * A running or finished combat is returned unchanged.
 */
export function startPrepared(encounter: Encounter, roll = Math.random): { encounter: Encounter; needsParty: boolean } {
  if (encounter.finished || encounter.round > 0) return { encounter, needsParty: false };
  const monsters = encounter.combatants.filter(row => row.kind !== "pc" && row.kind !== "lair" && !row.waiting);
  const rolled = monsters.length && monsters.every(needsInitiative) ? rollMonsterInitiative(encounter, roll) : encounter;
  if (rolled.combatants.some(row => row.kind === "pc" && !row.waiting && !isDefeated(row) && needsInitiative(row))) {
    return { encounter: rolled, needsParty: true };
  }
  return { encounter: nextTurn(rolled, roll), needsParty: false };
}

/** "Goblin ×3, Bugbear": combatants grouped by name (numbered copies together), PCs excluded, in roster order. */
export function rosterSummary(combatants: readonly Combatant[]) {
  const counts = new Map<string, number>();
  for (const row of combatants) {
    if (row.kind === "pc" || row.kind === "lair") continue;
    const name = row.name.replace(/\s+\d+$/, "");
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => count > 1 ? `${name} ×${count}` : name).join(", ");
}
