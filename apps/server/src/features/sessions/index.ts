import { discoveries } from "./discoveries.js";
import { randomUUID } from "node:crypto";
import { API_BASE, ROUTES, SyncFields } from "@dmsp/shared";
import type { Statement } from "better-sqlite3";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { recordChange, type Db } from "../../db/db.js";
import { worldRepository } from "../world/repository.js";

const Id = SyncFields.shape.id;
const Version = SyncFields.shape.version;
const NOTE_LIMIT = 20000;
const Note = z.string().max(NOTE_LIMIT);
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
const Outcome = z.object({
  summary: Note.trim().min(1),
  xp: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  xpNote: Note.default(""),
  treasure: Note.default(""),
  consequences: Note.default(""),
});
const Loot = z.object({
  id: Id,
  at: z.string().datetime(),
  item: z.string().trim().min(1).max(500),
  quantity: z.number().int().min(1).max(1000000).default(1),
  valueCp: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable().default(null),
  source: z.enum(["encounter", "location", "shop", "other"]).default("other"),
  sourceId: Id.nullable().default(null),
  sourceLabel: z.string().max(200).default(""),
  recipient: z.string().max(500).default(""),
});
const Improvised = z.object({
  id: Id,
  at: z.string().datetime(),
  name: z.string().trim().min(1).max(120),
  line: z.string().max(500).default(""),
  locationId: Id.nullable().default(null),
});
export type LootEntry = z.infer<typeof Loot>;
const State = z.object({
  name: z.string().trim().min(1).max(120),
  status: z.enum(["draft", "ready", "played"]),
  prep: Prep,
  outcome: Outcome.optional(),
  carry: z.array(z.string()).optional(),
  revealed: z.array(z.object({ id: z.string().max(512), at: z.string().datetime() })).optional(),
  log: z.array(z.object({ id: Id, at: z.string().datetime(), text: Note })).optional(),
  loot: z.array(Loot).max(2000).optional(),
  improvised: z.array(Improvised).max(500).optional(),
  /** Campaign entities likely to appear this session, in the DM's order. */
  cast: z.array(Id).max(200).refine(ids => new Set(ids).size === ids.length, "Duplicate cast entry.").optional(),
  /** Prepared combats linked to this session, in the DM's order. */
  combats: z.array(Id).max(50).refine(ids => new Set(ids).size === ids.length, "Duplicate combat.").optional(),
});
const Create = State.pick({ name: true, prep: true }).partial({ prep: true }).extend({
  id: Id, status: z.enum(["draft", "ready"]).optional(),
});
const Update = State.omit({ carry: true, outcome: true }).extend({
  status: z.enum(["draft", "ready"]), version: Version,
  // Length is checked against the saved session, which may hold longer lines written before the journal cut them.
  log: z.array(z.object({ id: Id, at: z.string().datetime(), text: z.string() })).optional(),
});
const emptyPrep = {
  characters: "", opening: "", scenes: "", discoveries: "", locations: "", npcs: "", opposition: "", rewards: "",
} satisfies z.infer<typeof Prep>;
const Scope = z.object({ campaignId: Id });
const Params = Scope.extend({ id: Id });
const ListQuery = z.object({
  cursor: Id.optional(),
  limit: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(200)).default(50),
});
const DeleteQuery = z.object({ version: z.string().regex(/^\d+$/).transform(Number).pipe(Version) });

type Summary = SyncFields & { campaignId: string } & Omit<z.infer<typeof State>, "prep">;
type Row = Omit<Summary, "name" | "status"> & { data: string };
const updateSession = "UPDATE sessions SET data = ?, version = ?, updated_at = ? WHERE id = ?";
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

/** Generated lines (long travels, many dates) end at the note limit: a longer one would block every later save. */
function cutNote(text: string) {
  if (text.length <= NOTE_LIMIT) return text;
  const lastItem = text.lastIndexOf("; ", NOTE_LIMIT - 2);
  return text.slice(0, lastItem > 0 ? lastItem : NOTE_LIMIT - 2) + " …";
}

export function sessionJournal(db: Db, campaignId: string, id: string) {
  const row = db.prepare(`SELECT ${columns}, data FROM sessions
    WHERE campaign_id = ? AND id = ? AND deleted_at IS NULL`).get(campaignId, id) as Row | undefined;
  if (!row) fail(404, "not_found", "Session not found.");
  const current = hydrate(row);
  if (current.status === "played") fail(409, "session_closed", "Session is closed.");
  const update = db.prepare(updateSession);
  return {
    log: current.log ?? [],
    loot: current.loot ?? [],
    write: (log: NonNullable<typeof current.log>, loot = current.loot) => persist(db, update, current, {
      loot, log: log.map(entry => current.log?.includes(entry) ? entry : { ...entry, text: cutNote(entry.text) }),
    }),
  };
}

function persist(db: Db, update: Statement<unknown[]>, current: ReturnType<typeof hydrate>, patch: Partial<z.infer<typeof State>>) {
  const { name, status, prep, revealed, log, loot, improvised, cast, combats, outcome, carry } = current;
  update.run(JSON.stringify({ name, status, prep, revealed, log, loot, improvised, cast, combats, outcome, carry, ...patch }),
    current.version + 1, new Date().toISOString(), current.id);
  recordChange(db, "sessions", current.id, current.version + 1);
}

/**
 * NPCs improvised at the table are written into the session first (so the offline queue carries them) and created
 * here as `npc` entries with the same id. An id that already exists, even deleted, is never recreated.
 */
function syncImprovised(db: Db, campaignId: string, before: z.infer<typeof Improvised>[] | undefined,
  improvised: z.infer<typeof Improvised>[] | undefined) {
  if (!before?.length && !improvised?.length) return;
  const { entities } = worldRepository(db);
  // Undo at the table drops the NPC from the session: remove its entry too while nobody has edited it.
  const kept = new Set(improvised?.map(npc => npc.id));
  for (const npc of before ?? []) {
    const entity = kept.has(npc.id) ? undefined : entities.get(npc.id);
    if (!entity || entity.campaignId !== campaignId || entity.deletedAt !== null || entity.version !== 0) continue;
    const now = new Date().toISOString();
    entities.save({ ...entity, updatedAt: now, deletedAt: now, version: 1 }, false);
  }
  for (const npc of improvised ?? []) {
    if (entities.get(npc.id)) continue;
    const home = npc.locationId ? entities.get(npc.locationId) : undefined;
    const homeLocationId = home && home.campaignId === campaignId && home.type === "location" && home.deletedAt === null
      ? home.id : null;
    const now = new Date().toISOString();
    entities.save({
      id: npc.id, campaignId, type: "npc", name: npc.name, summary: npc.line, body: "", imageAssetId: null,
      tags: [], parentId: null, createdAt: now, updatedAt: now, version: 0, deletedAt: null,
      data: { race: "", profession: "", factionId: null, homeLocationId, motivation: "", quirk: "", voice: "", statsRef: null, spells: [], alive: true, dates: [] },
    }, true);
  }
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
  const update = db.prepare(updateSession);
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

  // Full sessions for the campaign journal search and the loot ledger (Table falls back to its synced copy).
  const journal = db.prepare(`SELECT ${columns}, data FROM sessions
    WHERE campaign_id = ? AND deleted_at IS NULL ORDER BY created_at, rowid`);
  app.get(path + "/journal", request => {
    const { campaignId } = parse(Scope, request.params);
    requireCampaign(campaignId);
    return (journal.all(campaignId) as Row[]).map(hydrate);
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
      if (current.status === "played") fail(409, "session_closed", "Session is closed.");
      if (state.log?.some(entry => entry.text.length > NOTE_LIMIT &&
          current.log?.find(saved => saved.id === entry.id)?.text !== entry.text)) {
        fail(400, "validation_error", `Notes are limited to ${NOTE_LIMIT} characters.`);
      }
      syncImprovised(db, campaignId, current.improvised, state.improvised);
      persist(db, update, current, state);
      return requireSession(campaignId, id);
    }).immediate();
  });

  app.post(path + "/:id/close", request => {
    const { campaignId, id } = parse(Params, request.params);
    const { version, outcome, nextName } = parse(z.object({
      version: Version, outcome: Outcome, nextName: State.shape.name.default("Next session"),
    }), request.body);
    return db.transaction(() => {
      const current = requireVersion(campaignId, id, version);
      if (current.status === "played") fail(409, "session_closed", "Session is closed.");
      const carried = new Set(current.carry);
      const revealed = new Set(current.revealed?.map(entry => entry.id));
      const clues = discoveries(current.prep.discoveries).filter(clue => !carried.has(clue.id) && !revealed.has(clue.id));
      if (clues.length) {
        const nextId = db.prepare(`SELECT id FROM sessions WHERE campaign_id = ? AND id != ?
          AND deleted_at IS NULL AND json_extract(data, '$.status') = 'draft'
          ORDER BY (created_at < ?) ASC, created_at ASC, rowid ASC LIMIT 1`).pluck().get(campaignId, id, current.createdAt) as string | undefined;
        const next = nextId ? requireSession(campaignId, nextId) : undefined;
        const existing = next?.prep.discoveries ?? "";
        const counts = new Map<string, number>();
        for (const clue of discoveries(existing)) counts.set(clue.text, (counts.get(clue.text) ?? 0) + 1);
        const additions = clues.filter(clue => {
          const count = counts.get(clue.text) ?? 0;
          counts.set(clue.text, count - 1);
          return count <= 0;
        }).map(clue => "- " + clue.text);
        const prep = { ...(next?.prep ?? emptyPrep), discoveries: [existing, additions.join("\n")].filter(Boolean).join("\n") };
        parse(Prep, prep);
        if (next) {
          if (additions.length) persist(db, update, next, { prep });
        } else {
          const draftId = randomUUID();
          const now = new Date().toISOString();
          insert.run(draftId, campaignId, now, now, JSON.stringify({ name: nextName, status: "draft", prep }));
          recordChange(db, "sessions", draftId, 0);
        }
        for (const clue of clues) carried.add(clue.id);
      }
      persist(db, update, current, { status: "played", outcome, carry: [...carried] });
      return requireSession(campaignId, id);
    }).immediate();
  });

  app.post(path + "/:id/reopen", request => {
    const { campaignId, id } = parse(Params, request.params);
    const { version } = parse(z.object({ version: Version }), request.body);
    return db.transaction(() => {
      const current = requireVersion(campaignId, id, version);
      if (current.status !== "played") fail(409, "session_open", "Session is already open.");
      persist(db, update, current, { status: "ready" });
      return requireSession(campaignId, id);
    }).immediate();
  });

  app.delete(path + "/:id", request => {
    const { campaignId, id } = parse(Params, request.params);
    const { version } = parse(DeleteQuery, request.query);
    return db.transaction(() => {
      const current = requireVersion(campaignId, id, version);
      if (current.status === "played") fail(409, "session_closed", "Session is closed.");
      const now = new Date().toISOString();
      remove.run(now, now, version + 1, id);
      recordChange(db, "sessions", id, version + 1);
      return { ...current, deletedAt: now, updatedAt: now, version: version + 1 };
    }).immediate();
  });
};

export default sessionsRoutes;
