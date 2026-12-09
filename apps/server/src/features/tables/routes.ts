import { randomInt } from "node:crypto";
import { MAX_ENTRIES, MAX_WEIGHT, RandomTable, TableContent, rollTable, tableNameKey } from "@dmsp/generators";
import { ROUTES, SyncFields, newSyncFields } from "@dmsp/shared";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { Db } from "../../db/db.js";
import { invalid, notFound, syncedStore, worldRepository, WorldError } from "../world/repository.js";
import { effectiveZone } from "../world/zones.js";

const Id = SyncFields.shape.id;
const Version = SyncFields.shape.version;
const Params = z.object({ id: Id, campaignId: Id.optional() });
const Content = TableContent.extend({ id: Id.optional(), campaignId: Id.nullable().optional() });
const Update = Content.extend({ version: Version });
const UInt = z.string().regex(/^\d+$/).transform(Number);
const PageQuery = z.object({
  cursor: Id.optional(),
  limit: UInt.pipe(z.number().int().min(1).max(200)).default("50"),
  includeDeleted: z.enum(["true", "false"]).optional(),
});
const DeleteQuery = z.object({ version: UInt.pipe(Version) });
const RollBody = z.object({
  roll: z.number().int().min(1).max(MAX_ENTRIES * MAX_WEIGHT).optional(),
  version: Version.optional(),
});

function input<S extends z.ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) invalid(result.error.issues.map(issue => [issue.path.join("."), issue.message].filter(Boolean).join(" ")).join(". "));
  return result.data;
}

function checkVersion(expected: number | undefined, table: RandomTable) {
  if (expected !== undefined && expected !== table.version) {
    throw new WorldError(409, "version_conflict", "Record version has changed");
  }
}

export const campaignTablesPath = "/campaigns/:campaignId" + ROUTES.tables;

export function tableRepository(db: Db) {
  const tables = syncedStore(db, "random_tables", RandomTable, ["campaignId", "name", "entries"], ["entries"]);
  const world = worldRepository(db);

  function activeCampaign(id: string) {
    const campaign = world.campaigns.get(id);
    if (!campaign || campaign.deletedAt !== null) notFound();
  }

  return {
    tables,
    activeCampaign,
    roll(table: RandomTable, campaignId: string | null, rootDraw?: (total: number) => number) {
      let library: Map<string, RandomTable> | undefined;
      return rollTable(table, name => {
        if (!library) {
          const candidates = tables.list(["deleted_at IS NULL", "(campaign_id IS NULL OR campaign_id = ?)"], [campaignId]);
          library = new Map();
          for (const candidate of candidates) {
            const key = tableNameKey(candidate.name);
            const previous = library.get(key);
            if (!previous || (previous.campaignId === null && candidate.campaignId !== null)) library.set(key, candidate);
          }
          library.set(tableNameKey(table.name), table);
        }
        return library.get(tableNameKey(name));
      }, total => randomInt(1, total + 1), rootDraw);
    },
    forZone(campaignId: string, entityId: string) {
      return db.transaction(() => {
        activeCampaign(campaignId);
        const entity = world.entities.get(entityId);
        if (!entity || entity.campaignId !== campaignId || entity.deletedAt !== null) notFound();
        const profile = effectiveZone(entity, world.entities.get);
        const applicable = [...new Set(profile.tableIds)].flatMap(id => {
          const table = tables.get(id);
          return table && table.deletedAt === null && (table.campaignId === null || table.campaignId === campaignId)
            ? [table] : [];
        });
        return { profile, tables: applicable };
      })();
    },
  };
}

export const tableRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  const repo = tableRepository(db);
  const write = <T>(action: () => T) => db.transaction(action).immediate();

  function scope(params: unknown) {
    const { campaignId } = input(Params.omit({ id: true }), params);
    if (campaignId) repo.activeCampaign(campaignId);
    return campaignId ?? null;
  }

  function active(id: string, campaignId: string | null) {
    const table = repo.tables.get(id);
    if (!table || table.deletedAt !== null || table.campaignId !== campaignId) notFound();
    return table;
  }

  app.get(campaignTablesPath + "/zone/:id", request => {
    const { id, campaignId } = input(Params.required(), request.params);
    return repo.forZone(campaignId, id);
  });

  for (const path of [ROUTES.tables, campaignTablesPath]) {
    app.get(path, request => {
      const campaignId = scope(request.params);
      const query = input(PageQuery, request.query);
      const conditions = ["campaign_id IS ?"];
      const values = [campaignId];
      if (query.includeDeleted !== "true") conditions.push("deleted_at IS NULL");
      if (query.cursor) {
        conditions.push("id > ?");
        values.push(query.cursor);
      }
      const records = repo.tables.list(conditions, values, query.limit + 1);
      const items = records.slice(0, query.limit);
      return { items, nextCursor: records.length > query.limit ? items.at(-1)!.id : null };
    });

    app.get(path + "/:id", request => active(input(Params, request.params).id, scope(request.params)));

    app.post(path, (request, reply) => {
      const { id, campaignId: requestedScope, ...content } = input(Content, request.body);
      const table = write(() => {
        const campaignId = scope(request.params);
        if (requestedScope !== undefined && requestedScope !== campaignId) invalid("Body campaignId must match the route scope");
        const fields = newSyncFields();
        const record = { ...content, ...fields, id: id ?? fields.id, campaignId };
        if (repo.tables.get(record.id)) throw new WorldError(409, "already_exists", "Record id already exists");
        return repo.tables.save(record, true);
      });
      return reply.code(201).send(table);
    });

    app.put(path + "/:id", request => {
      const { id } = input(Params, request.params);
      const { id: bodyId, campaignId: requestedScope, version, ...content } = input(Update, request.body);
      return write(() => {
        const campaignId = scope(request.params);
        const table = active(id, campaignId);
        if (bodyId !== undefined && bodyId !== id) invalid("Body id must match the route id");
        if (requestedScope !== undefined && requestedScope !== campaignId) invalid("Body campaignId must match the route scope");
        checkVersion(version, table);
        return repo.tables.save({ ...table, ...content, updatedAt: new Date().toISOString(), version: version + 1 }, false);
      });
    });

    app.delete(path + "/:id", request => {
      const { id } = input(Params, request.params);
      const { version } = input(DeleteQuery, request.query);
      return write(() => {
        const table = active(id, scope(request.params));
        checkVersion(version, table);
        const now = new Date().toISOString();
        return repo.tables.save({ ...table, updatedAt: now, deletedAt: now, version: version + 1 }, false);
      });
    });

    app.post(path + "/:id/roll", request => {
      const { id } = input(Params, request.params);
      const { roll, version } = input(RollBody, request.body ?? {});
      const table = active(id, scope(request.params));
      checkVersion(version, table);
      return repo.roll(table, table.campaignId, roll === undefined ? undefined : totalWeight => {
        if (roll > totalWeight) invalid("Roll exceeds the total table weight");
        return roll;
      });
    });
  }
};

export default tableRoutes;
