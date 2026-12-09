import { DocumentData, LocationData, NpcData, ShopData, SyncFields, ZoneProfile, type BookRecord, type NameCulture } from "@dmsp/shared";
import { z } from "zod";
import { rollWeighted, type RandomTable } from "./index.js";

export const WorldGenerator = z.enum(["settlement", "shop", "npc"]);
export type WorldGenerator = z.infer<typeof WorldGenerator>;

const base = z.object({
  name: z.string().trim().min(1),
  summary: z.string(),
  body: z.string(),
  parentId: SyncFields.shape.id.nullable(),
});

export const WorldDraft = z.discriminatedUnion("type", [
  base.extend({ type: z.literal("location"), data: LocationData }),
  base.extend({ type: z.literal("document"), data: DocumentData }),
  base.extend({ type: z.literal("shop"), data: ShopData }),
  base.extend({ type: z.literal("npc"), data: NpcData }),
]);
export type WorldDraft = z.infer<typeof WorldDraft>;

export const CultureName = z.object({ cultureId: SyncFields.shape.id, name: z.string().min(1) });
export interface WorldPreview {
  draft: WorldDraft;
  profile: ZoneProfile;
  cultureName: z.infer<typeof CultureName> | null;
}

type CatalogueItem = Pick<BookRecord, "ref" | "name" | "facets">;
const stockBudget = { destitute: 20, poor: 100, modest: 500, wealthy: 2500, opulent: 10000 };
const fallbackStock = [
  { ref: null, name: "Waxed cord", priceCp: 10 },
  { ref: null, name: "Pitch lantern", priceCp: 75 },
  { ref: null, name: "Canvas field bag", priceCp: 120 },
];

export function generateWorldDraft(
  kind: WorldGenerator,
  parentId: string | null,
  profile: ZoneProfile,
  tables: readonly RandomTable[],
  culture: NameCulture | undefined,
  items: readonly CatalogueItem[],
  draw: (totalWeight: number) => number,
): WorldPreview {
  const pick = <T>(values: readonly T[]) => rollWeighted(values.map(value => ({ value, weight: 1 })), draw).entry.value;
  const table = tables[0];
  const body = table ? rollWeighted(table.entries, draw).entry.text : "";
  const common = { parentId, summary: "", body };
  if (kind === "settlement") {
    const civilization = profile.civilization === "wilderness" ? "hamlet" : profile.civilization;
    const name = pick(["Alderrest", "Glassford", "Mothbridge", "Rookbarrow"]);
    return {
      draft: { ...common, type: "location", name, summary: `A ${civilization} in ${profile.biome} country.`,
        data: { kind: "settlement", zone: { civilization }, status: "", discovered: false } },
      profile, cultureName: null,
    };
  }
  if (kind === "shop") {
    const budget = stockBudget[profile.wealth];
    const eligible = items.flatMap(item => {
      const priceCp = item.facets.valueCp;
      return typeof priceCp === "number" && Number.isSafeInteger(priceCp) && priceCp >= 0 && priceCp <= budget
        ? [{ ref: item.ref, name: item.name, priceCp }] : [];
    });
    const pool: { ref: string | null; name: string; priceCp: number }[] = eligible.length ? eligible : fallbackStock.filter(item => item.priceCp <= budget);
    const stock = [...new Map(pool.map(item => [item.name.toLowerCase(), item])).values()];
    const count = Math.min(stock.length, profile.wealth === "destitute" ? 1 : 3);
    const inventory = Array.from({ length: count }, () => {
      const item = pick(stock);
      stock.splice(stock.indexOf(item), 1);
      return { ...item, quantity: null, notes: "", hiddenDc: null };
    });
    return {
      draft: { ...common, type: "shop", name: pick(["The Bent Pin", "The Copper Shelf", "The Packing Bench"]),
        data: { businessType: "General goods", ownerId: null, wealth: profile.wealth, inventory, menu: [] } },
      profile, cultureName: null,
    };
  }
  const available = culture ? [...new Set(Object.values(culture.lists).flat())]
    .filter(name => name.trim() === name && name.length > 0 && !culture.used.includes(name)) : [];
  const culturalName = available.length ? pick(available) : null;
  const profession = profile.civilization === "wilderness"
    ? pick(["Trail guide", "Surveyor", "Forager"])
    : pick(["Messenger", "Rope maker", "Mason"]);
  return {
    draft: { ...common, type: "npc", name: culturalName ?? pick(["Ivara Fen", "Tovin Reed", "Neris Vale"]),
      data: { race: "", profession, factionId: profile.dominantFactionId, homeLocationId: parentId,
        motivation: pick(["Pay off an old debt", "Earn a place on the council", "Find a missing apprentice"]),
        quirk: pick(["Collects broken keys", "Counts every doorway", "Sketches routes on scraps"]),
        voice: "", statsRef: null, alive: true } },
    profile, cultureName: culture && culturalName ? { cultureId: culture.id, name: culturalName } : null,
  };
}
