import { API_BASE, ROUTES, SyncFields, parseBookRef } from "@dmsp/shared";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { recordChange, type Db } from "../../db/db.js";

const Id = SyncFields.shape.id;
const Version = SyncFields.shape.version;
const Name = z.string().trim().min(1).max(120);
const Points = z.number().int().min(0).max(999999);
const Condition = z.object({ id: Id, name: Name, turns: Points.positive().nullable(), kind: z.string().max(40).optional(),
  expiresOn: z.object({ combatantId: Id, at: z.enum(["start", "end"]), round: Points }).optional() });
const Bonus = z.number().int().min(-20).max(30);
/** The DM's combat reference copy of a PC record (see PcData). */
const PcSheet = z.object({
  initiativeBonus: Bonus.optional(),
  speed: z.string().max(120).optional(),
  passivePerception: z.number().int().min(-99).max(99).optional(),
  spellSaveDc: z.number().int().min(0).max(99).optional(),
  saves: z.object({ str: Bonus, dex: Bonus, con: Bonus, int: Bonus, wis: Bonus, cha: Bonus }).partial().optional(),
  notes: z.string().max(500).optional(),
});
/** A monster's limited ability: recharge (d6 ≥ recharge), X/day uses or spell slots of a level. */
const Resource = z.object({
  id: z.string().min(1).max(64),
  name: Name,
  kind: z.enum(["recharge", "uses", "slot"]),
  max: Points.min(1).max(20),
  used: Points.max(20),
  recharge: z.number().int().min(2).max(6).optional(),
  level: z.number().int().min(1).max(9).optional(),
  lastRoll: z.number().int().min(1).max(6).optional(),
}).refine(entry => entry.used <= entry.max);
const Combatant = z.object({
  id: Id,
  name: Name,
  initiative: z.number().int().min(-999).max(999),
  /** A real 0; without it, 0 means no initiative yet. */
  rolled: z.boolean().optional(),
  hp: Points,
  maxHp: Points,
  kind: z.enum(["pc", "monster", "lair"]).optional(),
  order: z.number().int().optional(),
  ac: Points.optional(),
  dexMod: z.number().int().min(-20).max(20).optional(),
  xp: Points.optional(),
  tempHp: Points.optional(),
  defeated: z.boolean().optional(),
  deathSaves: z.object({ successes: Points.max(3), failures: Points.max(3) }).optional(),
  legendary: z.object({ max: Points.max(20), used: Points.max(20) }).refine(row => row.used <= row.max).optional(),
  reactionUsed: z.boolean().optional(),
  concentration: z.object({ spell: Name, dc: Points.optional(), checks: z.array(Points).max(20).optional() }).optional(),
  ref: z.string().max(512).refine(ref => parseBookRef(ref)?.kind === "creature").optional(),
  entityId: Id.optional(),
  sheet: PcSheet.optional(),
  side: z.enum(["enemy", "ally", "neutral"]).optional(),
  waiting: z.boolean().optional(),
  group: Id.optional(),
  note: z.string().max(200).optional(),
  resources: z.array(Resource).max(30).refine(rows => unique(rows.map(row => row.id))).optional(),
  conditions: z.array(Condition).max(30).default([]),
}).refine(row => row.hp <= row.maxHp && unique(row.conditions.map(condition => condition.id)));
const Roster = z.array(Combatant).max(100).refine(rows => unique(rows.map(row => row.id)));
const Create = z.object({ id: Id, name: Name, combatants: Roster.default([]) });
const Update = z.object({
  version: Version,
  name: Name,
  combatants: Roster,
  round: z.number().int().nonnegative().safe(),
  activeId: Id.nullable(),
  acted: z.array(Id).max(100),
  finished: z.boolean(),
  log: z.array(z.object({ id: Id.optional(), at: z.string().datetime(), text: z.string().max(2000) })).optional(),
}).refine(({ combatants, round, activeId, acted, finished }) => {
  const ids = new Set(combatants.map(row => row.id));
  if (!unique(acted) || acted.some(id => !ids.has(id) || id === activeId)) return false;
  if (!round) return activeId === null && acted.length === 0;
  if (finished || ids.size === 0) return activeId === null && acted.length === 0;
  return activeId === null ? acted.length === 0 : ids.has(activeId);
});
const Scope = z.object({ campaignId: Id });
const Params = Scope.extend({ id: Id });
const Query = z.object({
  cursor: Id.optional(),
  limit: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(200)).default(50),
  /** Only name, round and finished: enough to offer resuming a fight without its roster and log. */
  summary: z.literal("1").optional(),
});

type State = Omit<z.infer<typeof Update>, "version">;
type Row = SyncFields & { campaignId: string; data: string };
const columns = "id, campaign_id AS campaignId, created_at AS createdAt, updated_at AS updatedAt, version, deleted_at AS deletedAt, data";

function hydrate({ data, ...fields }: Row) {
  return { ...fields, ...JSON.parse(data) as State };
}

function unique(ids: string[]) {
  return new Set(ids).size === ids.length;
}

function fail(statusCode: number, code: string, message: string): never {
  throw Object.assign(new Error(message), { statusCode, code });
}

function parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) fail(400, "validation_error", result.error.message);
  return result.data;
}

const combatRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  const path = API_BASE + ROUTES.combats;
  const campaign = db.prepare("SELECT id FROM campaigns WHERE id = ? AND deleted_at IS NULL");
  const byId = db.prepare(`SELECT ${columns} FROM combats WHERE campaign_id = ? AND id = ? AND deleted_at IS NULL`);
  const list = db.prepare(`SELECT ${columns} FROM combats
    WHERE campaign_id = ? AND deleted_at IS NULL AND id > ? ORDER BY id LIMIT ?`);
  const summaries = db.prepare(`SELECT ${columns.replace(", data", "")}, json_extract(data, '$.name') AS name,
    json_extract(data, '$.round') AS round, json_extract(data, '$.finished') AS finished FROM combats
    WHERE campaign_id = ? AND deleted_at IS NULL AND id > ? ORDER BY id LIMIT ?`);
  const insert = db.prepare(`INSERT INTO combats (id, campaign_id, created_at, updated_at, version, data)
    VALUES (?, ?, ?, ?, 0, ?) ON CONFLICT(id) DO NOTHING`);
  const softDelete = db.prepare("UPDATE combats SET deleted_at = ?, updated_at = ?, version = ? WHERE id = ?");
  const update = db.prepare("UPDATE combats SET data = ?, version = ?, updated_at = ? WHERE id = ?");

  function requireCampaign(campaignId: string) {
    if (!campaign.get(campaignId)) fail(404, "not_found", "Campaign not found.");
  }

  function requireCombat(campaignId: string, id: string) {
    requireCampaign(campaignId);
    const row = byId.get(campaignId, id) as Row | undefined;
    if (!row) fail(404, "not_found", "Encounter not found.");
    return hydrate(row);
  }

  app.get(path, request => {
    const { campaignId } = parse(Scope, request.params);
    const { cursor, limit, summary } = parse(Query, request.query);
    requireCampaign(campaignId);
    if (summary) {
      const rows = summaries.all(campaignId, cursor ?? "", limit + 1) as { id: string; finished: number | null }[];
      const items = rows.slice(0, limit).map(row => ({ ...row, finished: Boolean(row.finished) }));
      return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
    }
    const rows = list.all(campaignId, cursor ?? "", limit + 1) as Row[];
    const items = rows.slice(0, limit).map(hydrate);
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  });

  app.get(path + "/:id", request => {
    const { campaignId, id } = parse(Params, request.params);
    return requireCombat(campaignId, id);
  });

  app.post(path, (request, reply) => {
    const { campaignId } = parse(Scope, request.params);
    const { id, name, combatants } = parse(Create, request.body);
    const saved = db.transaction(() => {
      requireCampaign(campaignId);
      const now = new Date().toISOString();
      const state: State = { name, combatants, round: 0, activeId: null, acted: [], finished: false };
      if (insert.run(id, campaignId, now, now, JSON.stringify(state)).changes !== 1) {
        fail(409, "version_conflict", "Encounter ID already exists.");
      }
      recordChange(db, "combats", id, 0);
      return requireCombat(campaignId, id);
    }).immediate();
    return reply.code(201).send(saved);
  });

  app.put(path + "/:id", request => {
    const { campaignId, id } = parse(Params, request.params);
    const { version, ...state } = parse(Update, request.body);
    return db.transaction(() => {
      const current = requireCombat(campaignId, id);
      if (current.version !== version) fail(409, "version_conflict", "Encounter version has changed.");
      update.run(JSON.stringify(state), version + 1, new Date().toISOString(), id);
      recordChange(db, "combats", id, version + 1);
      return requireCombat(campaignId, id);
    }).immediate();
  });

  app.delete(path + "/:id", request => {
    const { campaignId, id } = parse(Params, request.params);
    const { version } = parse(z.object({ version: z.coerce.number().pipe(Version) }), request.query);
    return db.transaction(() => {
      const current = requireCombat(campaignId, id);
      if (current.version !== version) fail(409, "version_conflict", "Encounter version has changed.");
      const now = new Date().toISOString();
      softDelete.run(now, now, version + 1, id);
      recordChange(db, "combats", id, version + 1);
      return { ...current, version: version + 1, updatedAt: now, deletedAt: now };
    }).immediate();
  });
};

export default combatRoutes;
