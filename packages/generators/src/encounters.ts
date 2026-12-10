import { Danger, SyncFields, type ZoneProfile } from "@dmsp/shared";
import { z } from "zod";
import type { TableRoll } from "./index.js";

const Id = SyncFields.shape.id;
export const generationContext = z.object({
  zoneId: Id.optional(),
  tableId: Id.optional(),
  partySize: z.number().int().min(1).max(80),
  partyLevel: z.number().int().min(1).max(20),
});

export const encounterInput = generationContext.extend({
  danger: Danger.optional(),
  count: z.number().int().min(1).max(20),
  excludeRef: z.string().max(512).optional(),
  anyBiome: z.boolean().default(false),
  /** Individual PC levels; when present they replace partySize × partyLevel for the difficulty budget. */
  partyLevels: z.array(z.number().int().min(1).max(20)).min(1).max(80).optional(),
});

export const lootInput = generationContext.extend({
  includeItem: z.boolean().default(true),
});

type GenerationResult = {
  profile: ZoneProfile;
  bookAvailable: boolean;
  table: (TableRoll & { name: string }) | null;
};

export type GeneratedEncounter = GenerationResult & {
  targetCr: number;
  creature: { ref: string; name: string; cr: number; hp: number | null; ac?: number | null } | null;
  count: number;
};

export type GeneratedLoot = GenerationResult & {
  gold: number;
  item: { ref: string; name: string } | null;
};

export function encounterCombat(
  id: string, creature: NonNullable<GeneratedEncounter["creature"]>, count: number, hp: number, newId: () => string,
) {
  const name = creature.name.trim().slice(0, 120);
  const combatants = Array.from({ length: count }, (_, index) => {
    const suffix = count > 1 ? " " + (index + 1) : "";
    return {
      id: newId(), name: name.slice(0, 120 - suffix.length) + suffix, initiative: 0,
      hp, maxHp: hp, ref: creature.ref, kind: "monster" as const,
      ...(typeof creature.ac === "number" && { ac: creature.ac }),
    };
  });
  return { id, name, combatants };
}

const xpByCr: Record<number, number> = {
  0: 10, 0.125: 25, 0.25: 50, 0.5: 100, 1: 200, 2: 450, 3: 700, 4: 1100, 5: 1800,
  6: 2300, 7: 2900, 8: 3900, 9: 5000, 10: 5900, 11: 7200, 12: 8400, 13: 10000,
  14: 11500, 15: 13000, 16: 15000, 17: 18000, 18: 20000, 19: 22000, 20: 25000,
  21: 33000, 22: 41000, 23: 50000, 24: 62000, 25: 75000, 26: 90000, 27: 105000,
  28: 120000, 29: 135000, 30: 155000,
};
const thresholds = [
  [25, 50, 75, 100], [50, 100, 150, 200], [75, 150, 225, 400], [125, 250, 375, 500],
  [250, 500, 750, 1100], [300, 600, 900, 1400], [350, 750, 1100, 1700],
  [450, 900, 1400, 2100], [550, 1100, 1600, 2400], [600, 1200, 1900, 2800],
  [800, 1600, 2400, 3600], [1000, 2000, 3000, 4500], [1100, 2200, 3400, 5100],
  [1250, 2500, 3800, 5700], [1400, 2800, 4300, 6400], [1600, 3200, 4800, 7200],
  [2000, 3900, 5900, 8800], [2100, 4200, 6300, 9500], [2400, 4900, 7300, 10900],
  [2800, 5700, 8500, 12700],
];

const multipliers = [0.5, 1, 1.5, 2, 2.5, 3, 4];
function multiplier(count: number, partySize: number) {
  const band = [1, 2, 6, 10, 14, Infinity].findIndex(limit => count <= limit) + 1;
  const offset = partySize < 3 ? 1 : partySize >= 6 ? -1 : 0;
  return multipliers[band + offset]!;
}

function partyThresholds(levels: readonly number[]) {
  const party = [0, 0, 0, 0];
  for (const level of levels) {
    thresholds[level - 1]?.forEach((value, index) => { party[index] = (party[index] ?? 0) + value; });
  }
  return party;
}

/** Danger aims at a 2014 DMG difficulty: safe → easy, frontier → medium, wild → hard, deadly → deadly. */
const dangerBand = { safe: 0, frontier: 1, wild: 2, deadly: 3 } as const;

/**
 * The highest challenge rating that keeps `count` identical creatures below the next difficulty
 * threshold for the zone's danger, so the encounter lands in the intended band when the pool allows.
 */
export function encounterTargetCr(danger: keyof typeof dangerBand, count: number, levels: readonly number[]) {
  const party = partyThresholds(levels);
  const band = dangerBand[danger];
  const ceiling = band === 3 ? party[3]! * 1.5 : party[band + 1]!;
  const perCreature = ceiling / multiplier(count, levels.length) / count;
  let best = 0;
  for (const [cr, xp] of Object.entries(xpByCr)) {
    if (xp < perCreature && Number(cr) > best) best = Number(cr);
  }
  return best;
}

export function encounterDifficulty(groups: readonly { cr: number; count: number }[], levels: readonly number[]) {
  return xpDifficulty(groups.flatMap(group => Array<number>(group.count).fill(xpByCr[group.cr] ?? 0)), levels);
}

/** 2014 DMG difficulty from each enemy's XP (the combat tracker's roster) and the party's levels. */
export function xpDifficulty(xps: readonly number[], levels: readonly number[]) {
  const xp = xps.reduce((total, value) => total + value, 0);
  const adjustedXp = xp * multiplier(xps.length, levels.length);
  const party = partyThresholds(levels);
  const rank = party.filter(value => adjustedXp >= value).length;
  return { adjustedXp, difficulty: (["trivial", "easy", "medium", "hard", "deadly"] as const)[rank]! };
}

export function isEncounterCreature(name: string, raw?: unknown) {
  if (typeof raw === "object" && raw !== null) {
    if (("isNpc" in raw && raw.isNpc === true) || ("isNamedCreature" in raw && raw.isNamedCreature === true)) return false;
  }
  return !/\(levels?\s+\d+(?:\s*[-–—]\s*\d+)?\)/i.test(name);
}
