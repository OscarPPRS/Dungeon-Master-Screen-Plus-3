import { Danger, SyncFields, type ZoneProfile } from "@dmsp/shared";
import { z } from "zod";
import type { TableRoll } from "./index.js";

const Id = SyncFields.shape.id;
export const generationContext = z.object({
  zoneId: Id.optional(),
  tableId: Id.optional(),
  partySize: z.number().int().min(1).max(12),
  partyLevel: z.number().int().min(1).max(20),
});

export const encounterInput = generationContext.extend({
  danger: Danger.optional(),
  count: z.number().int().min(1).max(20),
  anyBiome: z.boolean().default(false),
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
  creature: { ref: string; name: string; cr: number; hp: number | null } | null;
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
      hp, maxHp: hp, ref: creature.ref,
    };
  });
  return { id, name, combatants };
}
