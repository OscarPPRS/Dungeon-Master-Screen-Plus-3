import { randomInt } from "node:crypto";
import {
  ApiError, Campaign, Entity, EntityType, NameCulture, ROUTES, SyncFields, ZoneProfile,
  newSyncFields, resolveZoneProfile,
} from "@dmsp/shared";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { Db } from "../../db/db.js";
import { invalid, notFound, worldRepository, WorldError } from "./repository.js";

const Id = SyncFields.shape.id;
const Version = SyncFields.shape.version;
const Params = z.object({ id: Id, campaignId: Id.optional() });
const IncludeDeleted = z.enum(["true", "false"]).transform((value) => value === "true").optional();
const PageQuery = z.object({
  includeDeleted: IncludeDeleted,
  cursor: Id.optional(),
  limit: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(200)).optional(),
});
const EntityQuery = PageQuery.extend({ type: EntityType.optional(), parentId: Id.optional(), q: z.string().optional() });
const CreateBody = SyncFields.partial().passthrough();
const UpdateBody = CreateBody.extend({ version: Version });
const DeleteQuery = z.object({ version: z.string().regex(/^\d+$/).transform(Number).pipe(Version).optional() });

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

function ensureVersion(expected: number | undefined, current: number) {
  if (expected !== undefined && expected !== current) {
    throw new WorldError(409, "version_conflict", "Record version has changed");
  }
}

function nextVersion(record: SyncFields) {
  return { updatedAt: new Date().toISOString(), version: record.version + 1 };
}

export const worldRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  const repo = worldRepository(db);
  const write = <T>(action: () => T) => db.transaction(action).immediate();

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

  function ancestry(entity: Entity, validatingParent = false): Entity[] {
    const chain: Entity[] = [];
    const visited = new Set([entity.id]);
    let parentId = entity.parentId;
    while (parentId) {
      if (visited.has(parentId)) invalid("parentId creates a hierarchy cycle");
      visited.add(parentId);
      const parent = repo.entities.get(parentId);
      if (!parent || parent.campaignId !== entity.campaignId) {
        if (validatingParent) invalid("parentId must reference a location in the same campaign");
        break;
      }
      if (validatingParent && chain.length === 0 && (parent.deletedAt !== null || parent.type !== "location")) {
        invalid("parentId must reference an active location in the same campaign");
      }
      chain.push(parent);
      parentId = parent.parentId;
    }
    return chain.filter((parent) => parent.deletedAt === null);
  }

  function saveEntity(entity: Entity, creating: boolean) {
    if (creating || repo.entities.get(entity.id)?.parentId !== entity.parentId) ancestry(entity, true);
    const saved = repo.entities.save(entity, creating);
    repo.rewriteMentions(saved);
    return saved;
  }

  function crud<T extends WorldRecord>(
    path: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>, store: Store<T>,
    scoped: boolean, save = store.save,
  ) {
    const scope = (params: unknown) => scoped ? campaignScope(params) : undefined;
    app.get(path, (request) => {
      const campaignId = scope(request.params);
      const query: z.output<typeof EntityQuery> = path === ROUTES.entities
        ? input(EntityQuery, request.query)
        : input(PageQuery, request.query);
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
      const records = store.list(conditions, parameters, limit + 1);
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

    app.put(path + "/:id", (request) => {
      const { id } = input(Params, request.params);
      const body = input(UpdateBody, request.body);
      return write(() => {
        const campaignId = scope(request.params);
        const current = active(store, id, campaignId);
        ensureVersion(body.version, current.version);
        return save(parseRecord(body, { ...SyncFields.parse(current), ...nextVersion(current) }, campaignId), false);
      });
    });

    app.delete(path + "/:id", (request) => {
      const { id } = input(Params, request.params);
      const { version } = input(DeleteQuery, request.query);
      return write(() => {
        const current = active(store, id, scope(request.params));
        ensureVersion(version, current.version);
        const fields = nextVersion(current);
        return store.save({ ...current, ...fields, deletedAt: fields.updatedAt }, false);
      });
    });
  }

  crud(ROUTES.campaigns, Campaign, repo.campaigns, false);
  crud(ROUTES.entities, Entity, repo.entities, true, saveEntity);
  crud(ROUTES.nameCultures, NameCulture, repo.cultures, true);

  function requestedEntity(params: unknown) {
    const { id } = input(Params, params);
    return active(repo.entities, id, campaignScope(params));
  }

  app.get(ROUTES.backlinks, (request) => {
    const { id, campaignId } = requestedEntity(request.params);
    return repo.backlinks(campaignId, id);
  });

  app.get(ROUTES.entities + "/:id/children", (request) => {
    const { id, campaignId } = requestedEntity(request.params);
    return repo.entities.list(["campaign_id = ?", "parent_id = ?", "deleted_at IS NULL"], [campaignId, id]);
  });

  app.get(ROUTES.entities + "/:id/ancestors", (request) => ancestry(requestedEntity(request.params)));

  app.get(ROUTES.entities + "/:id/zone", (request) => {
    const entity = requestedEntity(request.params);
    const chain = [...ancestry(entity).reverse(), entity];
    return ZoneProfile.parse(resolveZoneProfile(chain.map((place) => place.type === "location" ? place.data.zone : undefined)));
  });

  app.post(ROUTES.nameCultures + "/:id/draw", (request) => {
    const { id } = input(Params, request.params);
    const { list } = input(z.object({ list: z.string() }), request.body);
    return write(() => {
      const culture = active(repo.cultures, id, campaignScope(request.params));
      const names = Object.hasOwn(culture.lists, list) ? culture.lists[list]! : [];
      const used = new Set(culture.used);
      const available = [...new Set(names)].filter((name) => !used.has(name));
      if (!available.length) throw new WorldError(409, "exhausted", "No unused names in this list");
      const name = available[randomInt(available.length)]!;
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
