import { z } from "zod";

/** Biomes map to the 5e.tools creature `environment` values where one exists. Custom biomes are allowed. */
export const BUILTIN_BIOMES = [
  "arctic", "coastal", "desert", "forest", "grassland", "hill", "mountain",
  "swamp", "underdark", "underwater", "urban", "savanna", "wasteland",
] as const;

export const Danger = z.enum(["safe", "frontier", "wild", "deadly"]);
export const Wealth = z.enum(["destitute", "poor", "modest", "wealthy", "opulent"]);
export const Civilization = z.enum(["wilderness", "hamlet", "village", "town", "city", "capital"]);

/**
 * Parameters every generator reads from the place where it is used.
 * A location stores a PARTIAL profile; the effective profile is resolved by inheritance
 * (region -> settlement -> building), see `resolveZoneProfile`.
 */
export const ZoneProfile = z.object({
  biome: z.string(),
  danger: Danger,
  wealth: Wealth,
  civilization: Civilization,
  dominantFactionId: z.string().uuid().nullable(),
  nameCultureId: z.string().uuid().nullable(),
  tone: z.array(z.string()),
  /** Custom random tables that apply in this zone, in priority order. */
  tableIds: z.array(z.string().uuid()),
});
export type ZoneProfile = z.infer<typeof ZoneProfile>;
export const PartialZoneProfile = ZoneProfile.partial();
export type PartialZoneProfile = z.infer<typeof PartialZoneProfile>;

export const DEFAULT_ZONE_PROFILE: ZoneProfile = {
  biome: "grassland",
  danger: "frontier",
  wealth: "modest",
  civilization: "wilderness",
  dominantFactionId: null,
  nameCultureId: null,
  tone: [],
  tableIds: [],
};

/**
 * Resolve the effective profile. `chain` goes from the OUTERMOST ancestor to the place itself;
 * each level overrides only the fields it defines. Custom tables accumulate (innermost first).
 */
export function resolveZoneProfile(
  chain: ReadonlyArray<PartialZoneProfile | null | undefined>,
  base: ZoneProfile = DEFAULT_ZONE_PROFILE,
): ZoneProfile {
  let result: ZoneProfile = { ...base, tone: [...base.tone], tableIds: [...base.tableIds] };
  for (const level of chain) {
    if (!level) continue;
    const { tableIds, ...rest } = level;
    const defined = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
    result = { ...result, ...defined };
    if (tableIds) result.tableIds = [...tableIds, ...result.tableIds.filter((t) => !tableIds.includes(t))];
  }
  return result;
}
