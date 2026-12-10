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

export interface Combatant {
  id: string;
  name: string;
  initiative: number;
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
  concentration?: { spell: string; dc?: number };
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
export function initiativeOrder(combatants: Combatant[]) {
  return [...combatants].sort((a, b) =>
    Number(isDefeated(a)) - Number(isDefeated(b)) || b.initiative - a.initiative ||
    Number(a.kind === "lair") - Number(b.kind === "lair") || (a.order ?? 0) - (b.order ?? 0));
}

export function isDefeated(row: Combatant) {
  return row.defeated ?? (row.kind === "pc" ? (row.deathSaves?.failures ?? 0) >= 3 : row.kind !== "lair" && row.hp === 0);
}

function expiry(row: Combatant, combatantId: string | null, at: "start" | "end", round: number) {
  return row.conditions.filter(({ expiresOn }) =>
    !expiresOn || expiresOn.combatantId !== combatantId || expiresOn.at !== at || expiresOn.round > round);

}

export function nextTurn(encounter: Encounter): Encounter {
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
  return selectTurn({ ...encounter, combatants: roster }, completed);
}

function selectTurn(encounter: Encounter, acted: string[]): Encounter {
  const order = initiativeOrder(encounter.combatants).filter(row => !isDefeated(row));
  if (!order.length) return { ...encounter, activeId: null, acted: [] };
  const next = encounter.round ? order.find(row => !acted.includes(row.id)) : undefined;
  const round = next ? encounter.round : encounter.round + 1;
  const activeId = (next ?? order[0])!.id;
  return { ...encounter, round, activeId, acted: next ? acted : [], combatants: encounter.combatants.map(row => ({
    ...row,
    conditions: expiry(row, activeId, "start", round),
    ...(row.id === activeId ? {
      ...(row.reactionUsed && { reactionUsed: false }),
      ...(row.legendary && { legendary: { ...row.legendary, used: 0 } }),
    } : {}),
  })) };
}

export function removeCombatant(encounter: Encounter, id: string): Encounter {
  const combatants = encounter.combatants.filter(row => row.id !== id);
  const acted = encounter.acted.filter(row => row !== id);
  const updated = { ...encounter, combatants, acted };
  if (!combatants.length) return { ...updated, activeId: null, acted: [] };
  return encounter.activeId === id ? selectTurn(updated, acted) : updated;
}

export function addCombatant(encounter: Encounter, row: Combatant): Encounter {
  return {
    ...encounter,
    combatants: [...encounter.combatants, row],
    activeId: encounter.round && !encounter.activeId && !isDefeated(row) ? row.id : encounter.activeId,
  };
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
      concentration: hp === 0 ? undefined : { ...row.concentration, dc: Math.max(row.concentration.dc ?? 0, concentrationDc(damage)) },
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
  return { ...row, conditions: [...row.conditions, { ...condition, ...(expiresOn && { expiresOn }) }] };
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

export function concentrationDc(damage: number) {
  return Math.max(10, Math.floor(damage / 2));
}

export function applyHp(encounter: Encounter, ids: readonly string[], delta: number): Encounter {
  return { ...encounter, combatants: encounter.combatants.map(row => ids.includes(row.id) ? adjustHp(row, delta) : row) };
}

export function combatSummary(encounter: Encounter, activePcCount: number) {
  const defeated = encounter.combatants.filter(row => row.kind !== "pc" && row.kind !== "lair" && isDefeated(row));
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

export function referenceHpFormula(raw: unknown) {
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
}

/** A template from a 5e.tools-shaped stat block (book record or campaign monster). */
export function creatureTemplate(name: string, raw: unknown, links: Pick<CreatureTemplate, "ref" | "entityId"> = {}): CreatureTemplate {
  return { name, ...links, hp: referenceHp(raw), hpFormula: referenceHpFormula(raw), stats: referenceStats(raw) };
}

/** A template copied from a combatant already in the roster ("one more goblin"). */
export function combatantTemplate(row: Combatant): CreatureTemplate {
  const base = row.name.replace(/ \d+$/, "");
  return { name: base, ref: row.ref, entityId: row.entityId, hp: row.maxHp,
    stats: { dexMod: row.dexMod, ac: row.ac, xp: row.xp, legendary: row.legendary && { max: row.legendary.max, used: 0 } } };
}

/** Ready-to-add monsters: numbered names, average (or rolled) HP and individually rolled initiative. */
export function creatureCombatants(template: CreatureTemplate, existing: readonly Combatant[], quantity: number,
  { newId, roll = Math.random, rollHp = false }: { newId: () => string; roll?: () => number; rollHp?: boolean }): Combatant[] {
  const room = Math.max(0, Math.min(quantity, ROSTER_LIMIT - existing.length));
  return numberedNames(existing, template.name, room).map(name => {
    const rolled = rollHp && template.hpFormula ? rollDice(template.hpFormula, roll) : undefined;
    const maxHp = Math.min(999999, Math.max(rolled === undefined ? 0 : 1, rolled ?? template.hp ?? 0));
    const stats = Object.fromEntries(Object.entries(template.stats).filter(([, value]) => value !== undefined));
    return {
      id: newId(), name, kind: "monster" as const, initiative: rollInitiative(template.stats.dexMod, roll),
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

/** Rolls d20 + initiative bonus for PCs still at 0 (no score entered yet). */
export function rollMissingPcInitiative(encounter: Encounter, roll = Math.random): Encounter {
  if (!encounter.combatants.some(row => row.kind === "pc" && row.initiative === 0)) return encounter;
  return { ...encounter, combatants: encounter.combatants.map(row => row.kind === "pc" && row.initiative === 0 && !isDefeated(row)
    ? { ...row, initiative: rollInitiative(row.sheet?.initiativeBonus ?? row.dexMod ?? 0, roll) } : row) };
}
