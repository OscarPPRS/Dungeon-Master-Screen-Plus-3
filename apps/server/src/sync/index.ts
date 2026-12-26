import { createHash } from "node:crypto";
import { API_BASE, ROUTES, SyncFields } from "@dmsp/shared";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { Db } from "../db/db.js";
import { decode, fail, parse, type Row } from "../features/map/records.js";

const tables = [
  "campaigns", "entities", "name_cultures", "assets", "maps", "map_versions",
  "map_markers", "random_tables", "combats", "sessions",
  "world_calendars", "world_clocks", "world_events",
] as const;
type Table = (typeof tables)[number];
const querySchema = z.object({
  campaignId: SyncFields.shape.id,
  since: z.string().regex(/^[1-9]\d*\.[1-9]\d*\.[a-f0-9]{64}$/).optional(),
  limit: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(500)).default(200),
});

type LogRow = { seq: number; table_name: string; record_id: string; version: number; changed_at: string };

function record(table: Table, row: Row) {
  const value = decode(row);
  switch (table) {
    case "entities":
      value.tags = JSON.parse(row.tags as string);
      value.data = JSON.parse(row.data as string);
      break;
    case "name_cultures":
      value.lists = JSON.parse(row.lists as string);
      value.used = JSON.parse(row.used as string);
      break;
    case "random_tables":
      value.entries = JSON.parse(row.entries as string);
      break;
    case "world_calendars":
      value.months = JSON.parse(row.months as string);
      break;
    case "world_events":
      value.detail = JSON.parse(row.detail as string);
      break;
    case "combats":
    case "sessions": {
      const { data, ...fields } = value;
      return { table, record: { ...JSON.parse(data as string), ...fields } };
    }
  }
  return { table, record: value };
}

function cursor(campaignId: string, scanned: number, entry: LogRow) {
  const digest = createHash("sha256").update(JSON.stringify([tables, campaignId, scanned, entry])).digest("hex");
  return `${scanned}.${entry.seq}.${digest}`;
}

const syncRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  const sources = new Map(tables.map(table => {
    const scope = table === "campaigns" ? "id" : "campaign_id";
    return [table, {
      snapshot: db.prepare(`SELECT * FROM ${table} WHERE ${scope} = ? ORDER BY id`),
      lookup: db.prepare(`SELECT * FROM ${table} WHERE ${scope} = ? AND id = ?`),
    }];
  }));
  // The cursor digest covers these columns in this order, so cursors issued before the log was scoped stay valid.
  const fields = "seq, table_name, record_id, version, changed_at";
  const head = db.prepare(`SELECT ${fields} FROM change_log ORDER BY seq DESC LIMIT 1`);
  const checkpoint = db.prepare(`SELECT ${fields} FROM change_log WHERE seq = ?`);
  // Entries without a scope (global tables, rows missing when the log was scoped) are read by every campaign.
  const scoped = db.prepare(`SELECT ${fields} FROM change_log WHERE campaign_id = ? AND seq > ? ORDER BY seq LIMIT ?`);
  const unscoped = db.prepare(`SELECT ${fields} FROM change_log WHERE campaign_id IS NULL AND seq > ? ORDER BY seq LIMIT ?`);

  app.get(API_BASE + ROUTES.sync + "/changes", (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const { campaignId, since, limit } = parse(querySchema, request.query);
    return db.transaction(() => {
      const last = head.get() as LogRow | undefined;
      if (!since) {
        const items = [...sources].flatMap(([table, source]) =>
          (source.snapshot.all(campaignId) as Row[]).map(row => record(table, row)));
        if (!items.some(item => item.table === "campaigns")) fail(404, "not_found", "Campaign not found.");
        // An imported campaign can exist before its first logged write.
        return { cursor: last ? cursor(campaignId, last.seq, last) : null, hasMore: false, items };
      }

      const [seq, observed] = since.split(".").map(Number) as [number, number, number];
      const previous = Number.isSafeInteger(observed) ? checkpoint.get(observed) as LogRow | undefined : undefined;
      if (!last || !previous || seq > observed || cursor(campaignId, seq, previous) !== since) {
        fail(409, "sync_cursor_invalid", "The sync checkpoint is no longer available.");
      }
      if (!sources.get("campaigns")!.lookup.get(campaignId, campaignId)) {
        fail(404, "not_found", "Campaign not found.");
      }
      const page = [
        ...scoped.all(campaignId, seq, limit + 1) as LogRow[],
        ...unscoped.all(seq, limit + 1) as LogRow[],
      ].sort((a, b) => a.seq - b.seq);
      const batch = page.slice(0, limit);
      const hasMore = page.length > limit;
      const seen = new Set<string>();
      const items = batch.flatMap(entry => {
        const table = entry.table_name as Table;
        const source = sources.get(table);
        const key = `${table}/${entry.record_id}`;
        if (!source || seen.has(key)) return [];
        seen.add(key);
        const row = source.lookup.get(campaignId, entry.record_id) as Row | undefined;
        return row ? [record(table, row)] : [];
      });
      return {
        // Once the campaign's entries run out, nothing of it lies before the observed head: skip to it.
        cursor: cursor(campaignId, hasMore ? batch.at(-1)!.seq : last.seq, last),
        hasMore,
        items,
      };
    })();
  });
};

export default syncRoutes;
