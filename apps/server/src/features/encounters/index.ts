import { randomInt } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { getResolvedCreature, listByFacet, openBookDb, searchBook } from "@dmsp/data-5e";
import { encounterInput, isEncounterCreature, lootInput, rollWeighted, type GeneratedEncounter, type GeneratedLoot } from "@dmsp/generators";
import { API_BASE, ROUTES, SyncFields, resolveZoneProfile } from "@dmsp/shared";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../../core/app.js";
import { invalid, notFound, worldRepository } from "../world/repository.js";
import { tableRepository } from "../tables/routes.js";

const scope = z.object({ campaignId: SyncFields.shape.id });
const draw = (max: number) => randomInt(1, max + 1);
const dangerFactor = { safe: 0.125, frontier: 0.25, wild: 0.5, deadly: 0.75 };
const wealthFactor = { destitute: 1, poor: 2, modest: 4, wealthy: 8, opulent: 16 };
const path = API_BASE + ROUTES.generate;

function parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) invalid(result.error.issues.map(issue => issue.path.join(".") + " " + issue.message).join(". "));
  return result.data;
}

const encounterRoutes: FastifyPluginAsync<AppDeps> = async (app, { db, config }) => {
  const repo = tableRepository(db);
  const world = worldRepository(db);
  const file = join(config.appDataDir, "book.sqlite");
  const book = existsSync(file) ? openBookDb(file) : undefined;
  if (book) app.addHook("onClose", async () => book.close());

  function context(campaignId: string, { zoneId, tableId }: { zoneId?: string; tableId?: string }) {
    return db.transaction(() => {
      repo.activeCampaign(campaignId);
      const zone = zoneId ? world.entities.get(zoneId) : undefined;
      if (zoneId && (zone?.type !== "location" || zone.campaignId !== campaignId || zone.deletedAt !== null)) notFound();
      const resolved = zone ? repo.forZone(campaignId, zone.id) : { profile: resolveZoneProfile([]), tables: [] };
      const table = resolved.tables.find(row => row.id === tableId);
      if (tableId && !table) invalid("Choose a table available in the selected zone.");
      return {
        profile: resolved.profile,
        bookAvailable: Boolean(book),
        table: table ? { name: table.name, tableId: table.id, version: table.version, ...rollWeighted(table.entries, draw) } : null,
      };
    })();
  }

  app.post(path + "/encounter", (request): GeneratedEncounter => {
    const { campaignId } = parse(scope, request.params);
    const input = parse(encounterInput, request.body);
    const result = context(campaignId, input);
    const danger = input.danger ?? result.profile.danger;
    const profile = { ...result.profile, danger };
    // A conservative per-creature CR target derived from the group's total levels and enemy count.
    const targetCr = input.partyLevel * input.partySize * dangerFactor[danger] / input.count;
    const candidates = book && (input.anyBiome || profile.biome.trim()) ? listByFacet(book, {
      environment: input.anyBiome ? undefined : profile.biome,
      minCr: 0, maxCr: targetCr,
    }).filter(row => isEncounterCreature(row.name) && row.ref !== input.excludeRef) : [];
    const nearest = candidates.reduce((highest, row) => Math.max(highest, Number(row.facets.cr)), -1);
    const best = candidates.filter(row => row.facets.cr === nearest);
    const chosen = best.length ? best[draw(best.length) - 1] : undefined;
    const stats = chosen && book ? getResolvedCreature(book, chosen.ref) : undefined;
    const hp = z.object({ hp: z.object({ average: z.number().int().min(0).max(999999) }) }).safeParse(stats);
    return {
      ...result, profile, targetCr, count: input.count,
      creature: chosen ? { ref: chosen.ref, name: chosen.name, cr: nearest, hp: hp.success ? hp.data.hp.average : null } : null,
    };
  });

  // Keep only the metadata needed to roll items, rather than retaining their raw records.
  let pricedItems: { ref: string; name: string; price: number }[] | undefined;
  app.post(path + "/loot", (request): GeneratedLoot => {
    const { campaignId } = parse(scope, request.params);
    const input = parse(lootInput, request.body);
    const result = context(campaignId, input);
    const budget = input.partyLevel * input.partySize * wealthFactor[result.profile.wealth];
    let gold = draw(budget);
    let item: GeneratedLoot["item"] = null;
    if (book && input.includeItem) {
      pricedItems ??= searchBook(book, { q: "", kind: "item", limit: Number.MAX_SAFE_INTEGER })
        .flatMap(({ ref, name, facets: { valueCp } }) =>
          typeof valueCp === "number" && Number.isSafeInteger(valueCp) && valueCp > 0
            ? [{ ref, name, price: Math.ceil(valueCp / 100) }] : []);
      const affordable = pricedItems.filter(row => row.price <= gold);
      const chosen = affordable.length ? affordable[draw(affordable.length) - 1] : undefined;
      if (chosen) {
        gold -= chosen.price;
        item = { ref: chosen.ref, name: chosen.name };
      }
    }
    return { ...result, gold, item };
  });
};

export default encounterRoutes;
