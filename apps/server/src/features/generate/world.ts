import { randomInt } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { openBookDb } from "@dmsp/data-5e";
import { CultureName, WorldDraft, WorldGenerator, WorldParameters, generateWorldDraft } from "@dmsp/generators";
import { API_BASE, DEFAULT_ZONE_PROFILE, Entity, ROUTES, SyncFields, newSyncFields } from "@dmsp/shared";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../../core/app.js";
import { referenceSearch } from "../reference/search.js";
import { tableRepository } from "../tables/routes.js";
import { ancestry } from "../world/zones.js";
import { invalid, notFound, validateEntityReferences, worldRepository, WorldError } from "../world/repository.js";

const path = API_BASE + ROUTES.generate + "/world";
const Id = SyncFields.shape.id;
const Scope = z.object({ campaignId: Id });
const PreviewBody = z.object({ kind: WorldGenerator, parentId: Id.nullable(), parameters: WorldParameters.optional() });
const SaveBody = z.object({ id: Id, draft: WorldDraft, cultureName: CultureName.nullable() });

function input<S extends z.ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) invalid(result.error.issues.map(issue => issue.message).join(". "));
  return result.data;
}

const worldGeneratorRoutes: FastifyPluginAsync<AppDeps> = async (app, { db, config }) => {
  const world = worldRepository(db);
  const tables = tableRepository(db);
  const file = join(config.appDataDir, "book.sqlite");
  const bookDb = existsSync(file) ? openBookDb(file) : undefined;
  if (bookDb) app.addHook("onClose", async () => bookDb.close());
  const search = bookDb && referenceSearch(bookDb);

  function zoneContext(campaignId: string, parentId: string | null) {
    tables.activeCampaign(campaignId);
    if (!parentId) return { profile: DEFAULT_ZONE_PROFILE, tables: [] };
    const parent = world.entities.get(parentId);
    if (parent?.type !== "location" || parent.deletedAt !== null || parent.campaignId !== campaignId) notFound();
    return tables.forZone(campaignId, parentId);
  }

  app.post(path + "/preview", request => {
    const { campaignId } = input(Scope, request.params);
    const { kind, parentId, parameters } = input(PreviewBody, request.body);
    const { profile, tables: available } = zoneContext(campaignId, parentId);
    const culture = profile.nameCultureId ? world.cultures.get(profile.nameCultureId) : undefined;
    const activeCulture = culture?.campaignId === campaignId && culture.deletedAt === null ? culture : undefined;
    const faction = profile.dominantFactionId && world.entities.get(profile.dominantFactionId);
    const items = kind === "shop" ? search?.("", ["item"], 200, null) ?? [] : [];
    const result = generateWorldDraft(kind, parentId, profile, available, activeCulture, items, total => randomInt(1, total + 1), parameters,
      table => tables.roll(table, campaignId).entry.text);
    if (result.draft.type === "npc" &&
        (!faction || faction.type !== "faction" || faction.deletedAt !== null || faction.campaignId !== campaignId)) {
      result.draft.data.factionId = null;
    }
    return result;
  });

  app.post(path + "/save", (request, reply) => {
    const { campaignId } = input(Scope, request.params);
    const { id, draft, cultureName } = input(SaveBody, request.body);
    const result = db.transaction(() => {
      tables.activeCampaign(campaignId);
      const existing = world.entities.get(id);
      if (existing) {
        const previous = WorldDraft.safeParse(existing);
        if (existing.campaignId === campaignId && existing.deletedAt === null && previous.success &&
            isDeepStrictEqual(previous.data, draft)) return { entity: existing, created: false };
        throw new WorldError(409, "already_exists", "Record id already exists");
      }
      const { profile } = zoneContext(campaignId, draft.parentId);
      const entity = Entity.parse({ ...newSyncFields(), ...draft, id, campaignId });
      ancestry(entity, world.entities.get, true);
      validateEntityReferences(entity, undefined, world.entities.get);

      if (entity.type === "npc" && cultureName && entity.name === cultureName.name) {
        const culture = world.cultures.get(cultureName.cultureId);
        if (profile.nameCultureId !== cultureName.cultureId || culture?.campaignId !== campaignId ||
            culture.deletedAt !== null || culture.used.includes(entity.name) ||
            !Object.values(culture.lists).some(list => list.includes(entity.name))) {
          throw new WorldError(409, "name_unavailable", "The cultural name is no longer available. Edit it or generate a new preview.");
        }
        world.cultures.save({ ...culture, used: [...culture.used, entity.name],
          version: culture.version + 1, updatedAt: entity.updatedAt }, false);
      }

      const saved = world.entities.save(entity, true);
      world.rewriteMentions(saved);
      return { entity: saved, created: true };
    }).immediate();
    return reply.code(result.created ? 201 : 200).send(result.entity);
  });
};

export default worldGeneratorRoutes;
