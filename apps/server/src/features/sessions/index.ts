import { API_BASE, ROUTES, SyncFields } from "@dmsp/shared";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { recordChange, type Db } from "../../db/db.js";

const Id = SyncFields.shape.id;
const Version = SyncFields.shape.version;
const Note = z.string().max(20000);
const Prep = z.object({
  characters: Note,
  opening: Note,
  scenes: Note,
  discoveries: Note,
  locations: Note,
  npcs: Note,
  opposition: Note,
  rewards: Note,
}).strict();
const State = z.object({
  name: z.string().trim().min(1).max(120),
  status: z.enum(["draft", "ready"]),
  prep: Prep,
  revealed: z.array(z.object({ id: z.string().max(512), at: z.string().datetime() })).optional(),
  log: z.array(z.object({ id: Id, at: z.string().datetime(), text: Note })).optional(),
});
const Create = State.partial({ status: true, prep: true }).extend({ id: Id });
const Update = State.extend({ version: Version });
const emptyPrep = {
  characters: "", opening: "", scenes: "", discoveries: "", locations: "", npcs: "", opposition: "", rewards: "",
} satisfies z.infer<typeof Prep>;
const Scope = z.object({ campaignId: Id });
const Params = Scope.extend({ id: Id });
const ListQuery = z.object({
  cursor: Id.optional(),
  limit: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(200)).default("50"),
});
const DeleteQuery = z.object({ version: z.string().regex(/^\d+$/).transform(Number).pipe(Version) });

type Summary = SyncFields & { campaignId: string } & Omit<z.infer<typeof State>, "prep">;
type Row = Omit<Summary, "name" | "status"> & { data: string };
const columns = "id, campaign_id AS campaignId, created_at AS createdAt, updated_at AS updatedAt, version, deleted_at AS deletedAt";

function hydrate({ data, ...fields }: Row) {
  return { ...fields, ...JSON.parse(data) as z.infer<typeof State> };
}

function fail(statusCode: number, code: string, message: string): never {
  throw Object.assign(new Error(message), { statusCode, code });
}

function parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) fail(400, "validation_error", result.error.message);
  return result.data;
}

const sessionsRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  const path = API_BASE + ROUTES.sessions;
  const campaign = db.prepare("SELECT id FROM campaigns WHERE id = ? AND deleted_at IS NULL");
  const byId = db.prepare(`SELECT ${columns}, data FROM sessions WHERE campaign_id = ? AND id = ? AND deleted_at IS NULL`);
  const list = db.prepare(`SELECT ${columns}, json_extract(data, '$.name') AS name, json_extract(data, '$.status') AS status
    FROM sessions
    WHERE campaign_id = ? AND deleted_at IS NULL AND id > ? ORDER BY id LIMIT ?`);
  const insert = db.prepare(`INSERT INTO sessions (id, campaign_id, created_at, updated_at, version, data)
    VALUES (?, ?, ?, ?, 0, ?) ON CONFLICT(id) DO NOTHING`);
  const update = db.prepare("UPDATE sessions SET data = ?, version = ?, updated_at = ? WHERE id = ?");
  const remove = db.prepare("UPDATE sessions SET deleted_at = ?, updated_at = ?, version = ? WHERE id = ?");

  function requireCampaign(campaignId: string) {
    if (!campaign.get(campaignId)) fail(404, "not_found", "Campaign not found.");
  }

  function requireSession(campaignId: string, id: string) {
    requireCampaign(campaignId);
    const row = byId.get(campaignId, id) as Row | undefined;
    if (!row) fail(404, "not_found", "Session not found.");
    return hydrate(row);
  }

  function requireVersion(campaignId: string, id: string, version: number) {
    const current = requireSession(campaignId, id);
    if (current.version !== version) fail(409, "version_conflict", "Session version has changed.");
    return current;
  }

  app.get(path, request => {
    const { campaignId } = parse(Scope, request.params);
    const { cursor, limit } = parse(ListQuery, request.query);
    requireCampaign(campaignId);
    const rows = list.all(campaignId, cursor ?? "", limit + 1) as Summary[];
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  });

  app.get(path + "/:id", request => {
    const { campaignId, id } = parse(Params, request.params);
    return requireSession(campaignId, id);
  });

  app.post(path, (request, reply) => {
    const { campaignId } = parse(Scope, request.params);
    const { id, name, status = "draft", prep = emptyPrep } = parse(Create, request.body);
    const saved = db.transaction(() => {
      requireCampaign(campaignId);
      const now = new Date().toISOString();
      if (insert.run(id, campaignId, now, now, JSON.stringify({ name, status, prep })).changes !== 1) {
        fail(409, "version_conflict", "Session ID already exists.");
      }
      recordChange(db, "sessions", id, 0);
      return requireSession(campaignId, id);
    }).immediate();
    return reply.code(201).send(saved);
  });

  app.put(path + "/:id", request => {
    const { campaignId, id } = parse(Params, request.params);
    const { version, ...state } = parse(Update, request.body);
    return db.transaction(() => {
      const current = requireVersion(campaignId, id, version);
      update.run(JSON.stringify({ revealed: current.revealed, log: current.log, ...state }), version + 1, new Date().toISOString(), id);
      recordChange(db, "sessions", id, version + 1);
      return requireSession(campaignId, id);
    }).immediate();
  });

  app.delete(path + "/:id", request => {
    const { campaignId, id } = parse(Params, request.params);
    const { version } = parse(DeleteQuery, request.query);
    return db.transaction(() => {
      const current = requireVersion(campaignId, id, version);
      const now = new Date().toISOString();
      remove.run(now, now, version + 1, id);
      recordChange(db, "sessions", id, version + 1);
      return { ...current, deletedAt: now, updatedAt: now, version: version + 1 };
    }).immediate();
  });
};

export default sessionsRoutes;
