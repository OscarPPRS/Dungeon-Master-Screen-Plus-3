import { Civilization, DocumentData, LocationData, NpcData, ShopData, SyncFields, Wealth, ZoneProfile, type BookRecord, type NameCulture } from "@dmsp/shared";
import { z } from "zod";
import { rollWeighted, type RandomTable } from "./index.js";

export const WorldGenerator = z.enum(["settlement", "shop", "npc"]);
export type WorldGenerator = z.infer<typeof WorldGenerator>;

export const WorldParameters = z.object({
  wealth: Wealth.optional(),
  civilization: Civilization.optional(),
  businessType: z.string().trim().min(1).max(120).optional(),
  itemCount: z.number().int().min(1).max(12).optional(),
  language: z.enum(["en", "es"]).default("en"),
});
export type WorldParameters = z.input<typeof WorldParameters>;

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
const pools = {
  en: {
    settlements: ["Alderrest", "Glassford", "Mothbridge", "Rookbarrow"],
    shops: ["The Bent Pin", "The Copper Shelf", "The Packing Bench"],
    names: ["Ivara Fen", "Tovin Reed", "Neris Vale"],
    wild: ["Trail guide", "Surveyor", "Forager"],
    settled: ["Messenger", "Rope maker", "Mason"],
    motivations: ["Pay off an old debt", "Earn a place on the council", "Find a missing apprentice"],
    quirks: ["Collects broken keys", "Counts every doorway", "Sketches routes on scraps"],
    business: ["General goods", "Travel supplies", "Local trading post"],
    stock: ["Waxed cord", "Pitch lantern", "Canvas field bag", "Chalk", "Twine", "Sewing needle",
      "Wooden peg", "Candlestick", "Waterskin", "Tin cup", "Small pouch", "Flint"],
    civilization: ["wilderness", "hamlet", "village", "town", "city", "capital"],
    settlementSummary: (label: string) => `An outpost classified as ${label}.`,
  },
  es: {
    settlements: ["Alisombra", "Vadovidrio", "Puente Polilla", "Túmulo del Grajo"],
    shops: ["El Alfiler Torcido", "La Balda de Cobre", "El Banco del Arriero"],
    names: ["Ivara del Junco", "Tovin Ribera", "Neris del Valle"],
    wild: ["Guía de senderos", "Agrimensor", "Recolectora"],
    settled: ["Mensajero", "Cordelera", "Albañil"],
    motivations: ["Saldar una vieja deuda", "Conseguir un puesto en el consejo", "Encontrar a su aprendiz desaparecido"],
    quirks: ["Colecciona llaves rotas", "Cuenta cada puerta", "Dibuja rutas en retales de papel"],
    business: ["Ultramarinos", "Suministros de viaje", "Puesto de comercio"],
    stock: ["Cordel encerado", "Farol de brea", "Zurrón de lona", "Tiza", "Hilo", "Aguja de coser",
      "Clavija de madera", "Candelero", "Odre", "Taza de estaño", "Faltriquera", "Pedernal"],
    civilization: ["zona salvaje", "aldea", "pueblo", "villa", "ciudad", "capital"],
    settlementSummary: (label: string) => `Asentamiento de categoría ${label}.`,
  },
};

export function coinParts(cp: number) {
  return [Math.floor(cp / 100), Math.floor(cp % 100 / 10), cp % 10] as const;
}

export function formatCoins(cp: number, language: "en" | "es" = "en") {
  const units = language === "es" ? ["po", "pp", "pc"] : ["gp", "sp", "cp"];
  return coinParts(cp).flatMap((value, index) => value ? [`${value} ${units[index]}`] : []).join(" ") || `0 ${units[2]}`;
}

export function generateWorldDraft(
  kind: WorldGenerator,
  parentId: string | null,
  profile: ZoneProfile,
  tables: readonly RandomTable[],
  culture: NameCulture | undefined,
  items: readonly CatalogueItem[],
  draw: (totalWeight: number) => number,
  options: WorldParameters = {},
  rollBody = (table: RandomTable) => rollWeighted(table.entries, draw).entry.text,
): WorldPreview {
  profile = { ...profile, wealth: options.wealth ?? profile.wealth, civilization: options.civilization ?? profile.civilization };
  const pool = pools[options.language ?? "en"];
  const pick = <T>(values: readonly T[]) => rollWeighted(values.map(value => ({ value, weight: 1 })), draw).entry.value;
  const table = tables[0];
  const body = table ? rollBody(table) : "";
  const common = { parentId, summary: "", body };
  if (kind === "settlement") {
    const civilization = profile.civilization === "wilderness" ? "hamlet" : profile.civilization;
    const name = pick(pool.settlements);
    return {
      draft: { ...common, type: "location", name, summary: pool.settlementSummary(pool.civilization[Civilization.options.indexOf(civilization)] ?? civilization),
        data: { kind: "settlement", zone: { civilization }, status: "", discovered: false, dates: [] } },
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
    const fallback = pool.stock.map((name, index) => ({ ref: null, name, priceCp: Math.min(budget, [10, 75, 120][index] ?? index + 1) }));
    const defaultCount = profile.wealth === "destitute" ? 1 : 3;
    const stock = [...new Map<string, { ref: string | null; name: string; priceCp: number }>(
      [...fallback, ...eligible].map(item => [item.name.toLowerCase(), item]),
    ).values()];
    const catalogue = stock.filter(item => item.ref !== null);
    const count = options.itemCount ?? Math.min(catalogue.length || fallback.filter(item => item.priceCp < budget).length || 1, defaultCount);
    const inventory = Array.from({ length: count }, () => {
      const item = pick(catalogue.length ? catalogue : stock);
      if (catalogue.length) catalogue.splice(catalogue.indexOf(item), 1);
      stock.splice(stock.indexOf(item), 1);
      return { ...item, quantity: null, notes: "", hiddenDc: null };
    });
    return {
      draft: { ...common, type: "shop", name: pick(pool.shops),
        data: { businessType: options.businessType ?? (options.language ? pick(pool.business) : pool.business[0]!), ownerId: null, wealth: profile.wealth, inventory, menu: [] } },
      profile, cultureName: null,
    };
  }
  const available = culture ? [...new Set(Object.values(culture.lists).flat())]
    .filter(name => name.trim() === name && name.length > 0 && !culture.used.includes(name)) : [];
  const culturalName = available.length ? pick(available) : null;
  const profession = profile.civilization === "wilderness"
    ? pick(pool.wild)
    : pick(pool.settled);
  return {
    draft: { ...common, type: "npc", name: culturalName ?? pick(pool.names),
      data: { race: "", profession, factionId: profile.dominantFactionId, homeLocationId: parentId,
        motivation: pick(pool.motivations),
        quirk: pick(pool.quirks),
        voice: "", statsRef: null, spells: [], alive: true, dates: [] } },
    profile, cultureName: culture && culturalName ? { cultureId: culture.id, name: culturalName } : null,
  };
}
