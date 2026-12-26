import { randomInt } from "node:crypto";
import {
  ApiError, Campaign, Entity, EntityType, NameCulture, ROUTES, SyncFields,
  newSyncFields,
} from "@dmsp/shared";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { ancestry, effectiveZone } from "./zones.js";
import { removeAssetFile, removeCampaignAssets, softDeleteAssetIfUnreferenced } from "../map/assets.js";
import { sessionJournal } from "../sessions/index.js";
import { recordChange, type Db } from "../../db/db.js";
import { invalid, notFound, validateEntityReferences, worldRepository, WorldError } from "./repository.js";

const CAMPAIGN_CHILD_TABLES = [
  "entities", "name_cultures", "assets", "maps", "map_versions",
  "map_markers", "random_tables", "combats", "sessions",
  "world_calendars", "world_clocks", "world_events",
] as const;

const Id = SyncFields.shape.id;
const Version = SyncFields.shape.version;
const Params = z.object({ id: Id, campaignId: Id.optional() });
const IncludeDeleted = z.enum(["true", "false"]).transform((value) => value === "true").optional();
const limitUpTo = (max: number) =>
  z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(max)).optional();
const PageQuery = z.object({
  includeDeleted: IncludeDeleted,
  cursor: Id.optional(),
  limit: limitUpTo(200),
});
const EntityQuery = PageQuery.extend({
  type: EntityType.optional(),
  /** Several types, separated by commas. */
  types: z.string().transform(value => value.split(",")).pipe(z.array(EntityType)).optional(),
  parentId: Id.optional(),
  q: z.string().optional(),
});
/** `view=index` answers EntityIndexEntry rows, small enough for longer pages. */
const EntityIndexQuery = EntityQuery.extend({ view: z.literal("index"), limit: limitUpTo(1000) });
const CreateBody = SyncFields.partial().passthrough();
const UpdateBody = CreateBody.extend({ version: Version });
const DeleteQuery = z.object({ version: z.string().regex(/^\d+$/).transform(Number).pipe(Version) });

function input<S extends z.ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    invalid(result.error.issues.map(({ path, message }) => path.length ? `${path.join(".")}: ${message}` : message).join("; "));
  }
  return result.data;
}

type WorldRecord = Campaign | Entity | NameCulture;
type Store<T> = {
  get(id: string): T | undefined;
  list(conditions: string[], parameters: (string | number)[], limit?: number): T[];
  save(record: T, creating: boolean): T;
};

function ensureVersion(expected: number, current: number) {
  if (expected !== current) {
    throw new WorldError(409, "version_conflict", "Record version has changed");
  }
}

function nextVersion(record: SyncFields) {
  return { updatedAt: new Date().toISOString(), version: record.version + 1 };
}

export const worldRoutes: FastifyPluginAsync<{ db: Db; config?: { appDataDir?: string } }> = async (app, { db, config }) => {
  const repo = worldRepository(db);
  const write = <T>(action: () => T) => db.transaction(action).immediate();
  const configuredCalendar = db.prepare(`
    SELECT 1 FROM world_calendars WHERE campaign_id = ? AND deleted_at IS NULL AND months <> 'null'
  `);

  app.setErrorHandler((error: { statusCode?: number; code?: string; message: string }, _request, reply) => {
    const status = error.statusCode ?? 500;
    return reply.code(status).send(ApiError.parse({
      error: { code: status === 400 ? "validation_error" : error.code ?? "internal_error", message: error.message },
    }));
  });

  function active<T extends WorldRecord>(store: Store<T>, id: string, campaignId?: string): T {
    const record = store.get(id);
    if (!record || record.deletedAt !== null || (campaignId && (!("campaignId" in record) || record.campaignId !== campaignId))) {
      notFound();
    }
    return record;
  }

  function campaignScope(params: unknown) {
    const { campaignId } = input(Params.pick({ campaignId: true }).required(), params);
    active(repo.campaigns, campaignId);
    return campaignId;
  }

  function saveEntity(entity: Entity, creating: boolean) {
    const current = creating ? undefined : repo.entities.get(entity.id);
    if (!creating && current && current.type !== entity.type) {
      invalid("Entity type cannot be changed");
    }
    if (creating || current?.parentId !== entity.parentId) ancestry(entity, repo.entities.get, true);
    validateEntityReferences(entity, current, repo.entities.get);
    const saved = repo.entities.save(entity, creating);
    repo.rewriteMentions(saved);
    return saved;
  }

  function cascadeDeleteCampaign(campaignId: string, now: string) {
    for (const table of CAMPAIGN_CHILD_TABLES) {
      const rows = db.prepare(`SELECT id, version FROM ${table} WHERE campaign_id = ? AND deleted_at IS NULL`)
        .all(campaignId) as { id: string; version: number }[];
      if (!rows.length) continue;
      const softDelete = db.prepare(`UPDATE ${table} SET deleted_at = ?, updated_at = ?, version = ? WHERE id = ?`);
      for (const row of rows) {
        const next = row.version + 1;
        softDelete.run(now, now, next, row.id);
        recordChange(db, table, row.id, next);
      }
    }
    db.prepare("DELETE FROM mentions WHERE source_id IN (SELECT id FROM entities WHERE campaign_id = ?)").run(campaignId);
  }

  function crud<T extends WorldRecord>(
    path: string, schema: z.ZodType<T>, store: Store<T>,
    scoped: boolean, save = store.save,
  ) {
    const scope = (params: unknown) => scoped ? campaignScope(params) : undefined;
    app.get(path, (request) => {
      const campaignId = scope(request.params);
      const index = path === ROUTES.entities && (request.query as { view?: unknown }).view !== undefined;
      const query: z.output<typeof EntityQuery> =
        input(index ? EntityIndexQuery : path === ROUTES.entities ? EntityQuery : PageQuery, request.query);
      const conditions: string[] = [];
      const parameters: (string | number)[] = [];
      if (campaignId) {
        conditions.push("campaign_id = ?");
        parameters.push(campaignId);
      }
      if (!query.includeDeleted) conditions.push("deleted_at IS NULL");
      if (query.cursor) {
        conditions.push("id > ?");
        parameters.push(query.cursor);
      }
      if (query.type) {
        conditions.push("type = ?");
        parameters.push(query.type);
      }
      if (query.types) {
        conditions.push(`type IN (${query.types.map(() => "?").join(", ")})`);
        parameters.push(...query.types);
      }
      if (query.parentId) {
        conditions.push("parent_id = ?");
        parameters.push(query.parentId);
      }
      if (query.q) {
        conditions.push("(instr(world_lower(name), ?) > 0 OR instr(world_lower(summary), ?) > 0)");
        const search = query.q.toLowerCase();
        parameters.push(search, search);
      }
      const limit = query.limit ?? 50;
      const records: { id: string }[] = index ? repo.entityIndex(conditions, parameters, limit + 1)
        : store.list(conditions, parameters, limit + 1);
      const items = records.slice(0, limit);
      return { items, nextCursor: records.length > limit ? items.at(-1)!.id : null };
    });

    app.get(path + "/:id", (request) => {
      const { id } = input(Params, request.params);
      return active(store, id, scope(request.params));
    });

    function parseRecord(body: z.output<typeof CreateBody>, fields: SyncFields, campaignId?: string) {
      if (body.id !== undefined && body.id !== fields.id) invalid("Body id must match the route id");
      if (campaignId && body.campaignId !== undefined && body.campaignId !== campaignId) {
        invalid("Body campaignId must match the route campaignId");
      }
      return input(schema, { ...body, ...fields, ...(campaignId && { campaignId }) });
    }

    app.post(path, (request, reply) => {
      const body = input(CreateBody, request.body);
      const created = write(() => {
        const fields = newSyncFields();
        fields.id = body.id ?? fields.id;
        const record = parseRecord(body, fields, scope(request.params));
        if (store.get(record.id)) throw new WorldError(409, "already_exists", "Record id already exists");
        return save(record, true);
      });
      return reply.code(201).send(created);
    });

    app.put(path + "/:id", async (request) => {
      const { id } = input(Params, request.params);
      const body = input(UpdateBody, request.body);
      const result = write(() => {
        const campaignId = scope(request.params);
        const current = active(store, id, campaignId);
        ensureVersion(body.version, current.version);
        if ("type" in current && body.type !== current.type) {
          invalid("Entity type cannot be changed");
        }
        if ("currentDate" in current && configuredCalendar.get(id)) {
          if (body.currentDate !== undefined && body.currentDate !== current.currentDate) {
            invalid("Change the world date through the campaign calendar");
          }
          body.currentDate = current.currentDate;
        }
        const saved = save(parseRecord(body, { ...SyncFields.parse(current), ...nextVersion(current) }, campaignId), false);
        let orphanAssetId: string | null = null;
        if (path === ROUTES.entities && campaignId && "imageAssetId" in current && "imageAssetId" in saved &&
            current.imageAssetId && saved.imageAssetId !== current.imageAssetId &&
            softDeleteAssetIfUnreferenced(db, campaignId, current.imageAssetId, saved.updatedAt)) {
          orphanAssetId = current.imageAssetId;
        }
        return { saved, campaignId, orphanAssetId };
      });
      if (result.orphanAssetId && result.campaignId) {
        await removeAssetFile(db, result.campaignId, result.orphanAssetId, config?.appDataDir);
      }
      return result.saved;
    });

    app.delete(path + "/:id", async (request) => {
      const { id } = input(Params, request.params);
      const { version } = input(DeleteQuery, request.query);
      const result = write(() => {
        const campaignId = scope(request.params);
        const current = active(store, id, campaignId);
        ensureVersion(version, current.version);
        if (path === ROUTES.entities && campaignId) {
          if (repo.entities.list(["campaign_id = ?", "parent_id = ?", "deleted_at IS NULL"], [campaignId, id], 1).length) {
            throw new WorldError(409, "location_has_children", "Move the entries in Contains before deleting this location.");
          }
          if (db.prepare(`SELECT 1 FROM entities
            WHERE campaign_id = ? AND deleted_at IS NULL
              AND (json_extract(data, '$.homeLocationId') = ? OR json_extract(data, '$.holderId') = ?)
            LIMIT 1`).get(campaignId, id, id)) {
            throw new WorldError(409, "entity_has_references", "Reassign residents and carried items before deleting this entry.");
          }
          if (db.prepare("SELECT 1 FROM maps WHERE campaign_id = ? AND location_entity_id = ? AND deleted_at IS NULL LIMIT 1")
            .get(campaignId, id)) {
            throw new WorldError(409, "entity_has_references", "Unlink campaign maps referencing this location before deleting it.");
          }
        }
        const fields = nextVersion(current);
        if (path === ROUTES.campaigns) {
          cascadeDeleteCampaign(id, fields.updatedAt);
        }
        const deleted = store.save({ ...current, ...fields, deletedAt: fields.updatedAt }, false);
        let orphanAssetId: string | null = null;
        if (path === ROUTES.entities && campaignId && "imageAssetId" in current && current.imageAssetId &&
            softDeleteAssetIfUnreferenced(db, campaignId, current.imageAssetId, fields.updatedAt)) {
          orphanAssetId = current.imageAssetId;
        }
        return { deleted, campaignId, orphanAssetId };
      });
      if (path === ROUTES.campaigns) {
        await removeCampaignAssets(db, id, config?.appDataDir);
      } else if (result.orphanAssetId && result.campaignId) {
        await removeAssetFile(db, result.campaignId, result.orphanAssetId, config?.appDataDir);
      }
      return result.deleted;
    });
  }

  crud(ROUTES.campaigns, Campaign, repo.campaigns, false);
  app.get(ROUTES.entities + "/overview", request => {
    const campaignId = campaignScope(request.params);
    return { recent: repo.entityIndex(["campaign_id = ?", "deleted_at IS NULL"], [campaignId], 6, "updated_at DESC, id") };
  });
  crud(ROUTES.entities, Entity, repo.entities, true, saveEntity);
  crud(ROUTES.nameCultures, NameCulture, repo.cultures, true);

  function requestedEntity(params: unknown) {
    const { id } = input(Params, params);
    return active(repo.entities, id, campaignScope(params));
  }

  const salesPath = ROUTES.entities + "/:id/sales";
  const Sale = z.object({
    version: Version,
    index: z.number().int().nonnegative(),
    quantity: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    unitPriceCp: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    sessionId: Id.optional(),
    buyer: z.string().trim().max(120).optional(),
    language: z.enum(["en", "es"]).default("en"),
  });

  function shop(params: unknown, version: number) {
    const current = requestedEntity(params);
    if (current.type !== "shop") notFound();
    ensureVersion(version, current.version);
    return current;
  }

  app.post(salesPath, request => {
    const { version, index, quantity, unitPriceCp, sessionId, buyer, language } = input(Sale, request.body);
    return write(() => {
      const current = shop(request.params, version);
      const inventory = [...current.data.inventory];
      const line = inventory[index];
      if (!line || (line.quantity !== null && line.quantity < quantity)) invalid("Insufficient stock");
      if (line.quantity !== null) inventory[index] = { ...line, quantity: line.quantity - quantity };

      let journal;
      if (sessionId) {
        const session = sessionJournal(db, current.campaignId, sessionId);
        const { id, createdAt: at } = newSyncFields();
        const spanish = language === "es";
        const coins = [[Math.floor(unitPriceCp / 100), spanish ? "po" : "gp"],
          [Math.floor(unitPriceCp / 10) % 10, spanish ? "pp" : "sp"], [unitPriceCp % 10, spanish ? "pc" : "cp"]];
        const price = coins.filter(([amount]) => amount).map(coin => coin.join(" ")).join(" ") || (spanish ? "0 pc" : "0 cp");
        const customer = buyer || (spanish ? "El grupo" : "The party");
        const text = spanish ? `${customer} compra ${quantity} × ${line.name} a ${price}`
          : `${customer} buys ${quantity} × ${line.name} at ${price}`;
        // The same id ties the journal line and the loot ledger entry, so undo removes both.
        const valueCp = unitPriceCp * quantity;
        session.write([...session.log, { id, at, text }], [...session.loot, {
          id, at, item: line.name, quantity, valueCp: Number.isSafeInteger(valueCp) ? valueCp : null,
          source: "shop", sourceId: current.id, sourceLabel: current.name.slice(0, 200), recipient: buyer ?? "",
        }]);
        journal = { sessionId, entryId: id };
      }
      const fields = nextVersion(current);
      return repo.entities.save({ ...current, ...fields, data: { ...current.data, inventory,
        lastSale: { version: fields.version, index, quantity, unitPriceCp, buyer, journal },
      } }, false);
    });
  });

  app.post(salesPath + "/undo", request => {
    const { version } = input(z.object({ version: Version }), request.body);
    return write(() => {
      const current = shop(request.params, version);
      const { lastSale, ...data } = current.data;
      if (!lastSale || lastSale.version !== version) {
        throw new WorldError(409, "version_conflict", "The last sale can no longer be undone.");
      }
      const inventory = [...data.inventory];
      const line = inventory[lastSale.index];
      if (!line) invalid("Inventory line no longer exists");
      if (line.quantity !== null) inventory[lastSale.index] = { ...line, quantity: line.quantity + lastSale.quantity };
      if (lastSale.journal) {
        const { sessionId, entryId } = lastSale.journal;
        const session = sessionJournal(db, current.campaignId, sessionId);
        session.write(session.log.filter(entry => entry.id !== entryId), session.loot.filter(entry => entry.id !== entryId));
      }
      return repo.entities.save({ ...current, ...nextVersion(current), data: { ...data, inventory } }, false);
    });
  });

  app.get(ROUTES.backlinks, (request) => {
    const { id, campaignId } = requestedEntity(request.params);
    return repo.backlinks(campaignId, id);
  });

  app.get(ROUTES.entities + "/:id/children", (request) => {
    const { id, campaignId } = requestedEntity(request.params);
    const { depth } = input(z.object({ depth: z.literal("all").optional() }), request.query);
    const scope = ["campaign_id = ?", "deleted_at IS NULL"];
    if (depth !== "all") return repo.entities.list([...scope, "parent_id = ?"], [campaignId, id]);
    return repo.entities.list([...scope, `id IN (
      WITH RECURSIVE descendants(id) AS (
        SELECT id FROM entities WHERE campaign_id = ? AND parent_id = ? AND deleted_at IS NULL
        UNION
        SELECT e.id FROM entities e JOIN descendants d ON e.parent_id = d.id
          WHERE e.campaign_id = ? AND e.deleted_at IS NULL
      ) SELECT id FROM descendants
    )`, "id != ?"], [campaignId, campaignId, id, campaignId, id]);
  });

  app.get(ROUTES.entities + "/:id/relations", (request) => {
    const { id, campaignId, type } = requestedEntity(request.params);
    const find = (entityType: string, field: string) => repo.entities.list(
      ["campaign_id = ?", "deleted_at IS NULL", "type = ?", "json_extract(data, ?) = ?"],
      [campaignId, entityType, "$." + field, id],
    );
    return {
      members: type === "faction" ? find("npc", "factionId") : [],
      owners: type === "npc" ? find("shop", "ownerId") : [],
      carried: ["npc", "pc", "location"].includes(type) ? find("item", "holderId") : [],
      residents: type === "location" ? find("npc", "homeLocationId") : [],
    };
  });


  app.get(ROUTES.entities + "/:id/ancestors", (request) => ancestry(requestedEntity(request.params), repo.entities.get));

  app.get(ROUTES.entities + "/:id/zone", request => effectiveZone(requestedEntity(request.params), repo.entities.get));

  app.post(ROUTES.nameCultures + "/:id/draw", (request) => {
    const { id } = input(Params, request.params);
    const { list, name: chosen } = input(z.object({ list: z.string(), name: z.string().optional() }), request.body);
    return write(() => {
      const culture = active(repo.cultures, id, campaignScope(request.params));
      const names = Object.hasOwn(culture.lists, list) ? culture.lists[list]! : [];
      const used = new Set(culture.used);
      const available = [...new Set(names)].filter((name) => !used.has(name));
      if (!available.length) throw new WorldError(409, "exhausted", "No unused names in this list");
      if (chosen !== undefined && !available.includes(chosen)) {
        throw new WorldError(409, "exhausted", "The chosen name is no longer available");
      }
      const name = chosen ?? available[randomInt(available.length)]!;
      const updated = repo.cultures.save({ ...culture, ...nextVersion(culture), used: [...culture.used, name] }, false);
      return { name, culture: updated };
    });
  });

  app.post(ROUTES.nameCultures + "/:id/release", (request) => {
    const { id } = input(Params, request.params);
    const { name } = input(z.object({ name: z.string() }), request.body);
    return write(() => {
      const culture = active(repo.cultures, id, campaignScope(request.params));
      if (!culture.used.includes(name)) return culture;
      return repo.cultures.save({ ...culture, ...nextVersion(culture), used: culture.used.filter((used) => used !== name) }, false);
    });
  });
};
