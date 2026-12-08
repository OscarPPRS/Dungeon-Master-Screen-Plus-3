import type { SyncFields } from "@dmsp/shared";

export interface Condition {
  id: string;
  name: string;
  turns: number | null;
}

export interface Combatant {
  id: string;
  name: string;
  initiative: number;
  hp: number;
  maxHp: number;
  ref?: string;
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
}

// Equal initiatives keep roster insertion order, including across reloads.
export function initiativeOrder(combatants: Combatant[]) {
  return [...combatants].sort((a, b) => b.initiative - a.initiative);
}

export function nextTurn(encounter: Encounter): Encounter {
  const { activeId, combatants, acted, round } = encounter;
  if (encounter.finished || !combatants.length) return encounter;
  const roster = combatants.map(row => row.id !== activeId ? row : {
    ...row,
    conditions: row.conditions.flatMap(condition => {
      if (condition.turns === null) return [condition];
      return condition.turns > 1 ? [{ ...condition, turns: condition.turns - 1 }] : [];
    }),
  });
  const completed = activeId ? [...acted, activeId] : acted;
  return selectTurn({ ...encounter, combatants: roster }, completed);
}

function selectTurn(encounter: Encounter, acted: string[]): Encounter {
  const order = initiativeOrder(encounter.combatants);
  const next = order.find(row => !acted.includes(row.id));
  if (encounter.round && next) return { ...encounter, activeId: next.id, acted };
  return { ...encounter, round: encounter.round + 1, activeId: order[0]!.id, acted: [] };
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
    activeId: encounter.round && !encounter.activeId ? row.id : encounter.activeId,
  };
}

export function adjustHp(row: Combatant, delta: number): Combatant {
  return { ...row, hp: Math.max(0, Math.min(row.maxHp, row.hp + delta)) };
}

export function referenceHp(raw: unknown) {
  if (!raw || typeof raw !== "object" || !("hp" in raw)) return undefined;
  const hp = raw.hp;
  if (!hp || typeof hp !== "object" || !("average" in hp)) return undefined;
  const average = hp.average;
  if (typeof average === "number" && Number.isInteger(average) && average >= 0 && average <= 999999) return average;
}
