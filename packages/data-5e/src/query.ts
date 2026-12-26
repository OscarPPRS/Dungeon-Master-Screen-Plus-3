import Database from "better-sqlite3";
import type { BookKind, BookRecord } from "@dmsp/shared";

export type BookDb = Database.Database;

export function openBookDb(file: string): BookDb {
  return new Database(file, { readonly: true, fileMustExist: true });
}

interface RecordRow extends Omit<BookRecord, "facets" | "raw" | "srd"> {
  facets: string;
  raw: string;
  srd: 0 | 1;
}

const fields = "r.ref, r.kind, r.name, r.source, r.page, r.srd, r.facets, r.raw";

function decode(row: RecordRow): BookRecord {
  return { ...row, srd: row.srd === 1, facets: JSON.parse(row.facets), raw: JSON.parse(row.raw) };
}

export function getBookRecord(db: BookDb, ref: string): BookRecord | undefined {
  const row = db.prepare(`SELECT ${fields} FROM records r WHERE r.ref = ?`).get(ref) as RecordRow | undefined;
  return row && decode(row);
}

/** Returns the effective stat block, or undefined if the creature or its copy base is unavailable. */
export function getResolvedCreature(db: BookDb, ref: string): Record<string, unknown> | undefined {
  const row = db.prepare("SELECT raw, resolved FROM records WHERE kind = 'creature' AND ref = ?")
    .get(ref) as { raw: string; resolved: string | null } | undefined;
  if (!row) return undefined;
  if (row.resolved !== null) return JSON.parse(row.resolved);
  const raw = JSON.parse(row.raw);
  return raw._copy ? undefined : raw;
}

export interface BookSearch {
  q: string;
  kind?: BookKind;
  limit?: number;
}

function safeLimit(limit: number | undefined, defaultLimit: number): number {
  return limit === undefined || !Number.isFinite(limit) ? defaultLimit : Math.max(0, Math.trunc(limit));
}

export function searchBook(db: BookDb, { q, kind, limit }: BookSearch): BookRecord[] {
  const query = q.trim();
  const tokens = query.match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
  const args = { kind: kind ?? null, limit: safeLimit(limit, 25) };
  if (!tokens.length) {
    if (query) return [];
    return (db.prepare(`
      SELECT ${fields} FROM records r WHERE (@kind IS NULL OR r.kind = @kind)
      ORDER BY r.name COLLATE NOCASE, r.ref LIMIT @limit
    `).all(args) as RecordRow[]).map(decode);
  }
  const match = tokens.map((token) => `"${token}"*`).join(" AND ");
  return (db.prepare(`
    SELECT ${fields}
    FROM record_search JOIN records r ON r.id = record_search.rowid
    WHERE record_search MATCH @match AND (@kind IS NULL OR r.kind = @kind)
    ORDER BY r.name = @query COLLATE NOCASE DESC,
      r.id IN (SELECT rowid FROM record_search WHERE record_search MATCH @nameMatch) DESC,
      bm25(record_search, 10.0, 1.0), r.name COLLATE NOCASE, r.ref
    LIMIT @limit
  `).all({ ...args, query, match, nameMatch: `name : (${match})` }) as RecordRow[]).map(decode);
}

export interface CreatureFacets {
  kind?: "creature";
  environment?: string;
  minCr?: number;
  maxCr?: number;
  limit?: number;
}

export function listByFacet(db: BookDb, { environment, minCr, maxCr, limit }: CreatureFacets = {}): BookRecord[] {
  const env = environment?.trim().toLowerCase();
  const filters = ["r.kind = 'creature'"];
  if (env) filters.push("r.id IN (SELECT recordId FROM creature_environments WHERE environment = @env)");
  if (minCr !== undefined) filters.push("json_extract(r.facets, '$.cr') >= @minCr");
  if (maxCr !== undefined) filters.push("json_extract(r.facets, '$.cr') <= @maxCr");
  const rows = db.prepare(`
    SELECT ${fields} FROM records r WHERE ${filters.join(" AND ")}
    ORDER BY r.name COLLATE NOCASE, r.ref LIMIT @limit
  `).all({ env: env ?? null, minCr: minCr ?? null, maxCr: maxCr ?? null, limit: safeLimit(limit, -1) }) as RecordRow[];
  return rows.map(decode);
}

export interface EncounterCandidate {
  ref: string;
  name: string;
  cr: number;
  /** Only JSON `true` counts, as in the raw record. */
  isNpc: boolean;
  isNamedCreature: boolean;
  /** The importer's mark for creatures that only an adventure prints. */
  fromAdventure: boolean;
}

/**
 * The creatures with the highest CR in `[0, maxCr]` (optionally in one environment) that `eligible` accepts,
 * in `listByFacet` order, read as compact rows without decoding `raw`. Iterates by CR descending and stops
 * once the CR drops below the first eligible one.
 */
export function highestEncounterCandidates(
  db: BookDb, { environment, maxCr }: { environment?: string; maxCr: number },
  eligible: (candidate: EncounterCandidate) => boolean,
): EncounterCandidate[] {
  const env = environment?.trim().toLowerCase();
  // The flags are read per examined row: computing them in the ordered query would parse every `raw`.
  const flags = db.prepare(`SELECT json_type(raw, '$.isNpc') = 'true' AS isNpc,
    json_type(raw, '$.isNamedCreature') = 'true' AS isNamedCreature FROM records WHERE id = ?`);
  const rows = db.prepare(`
    SELECT r.id, r.ref, r.name, json_extract(r.facets, '$.cr') AS cr,
      coalesce(json_extract(r.facets, '$.fromAdventure'), 0) AS fromAdventure
    FROM records r
    WHERE r.kind = 'creature' AND json_extract(r.facets, '$.cr') >= 0 AND json_extract(r.facets, '$.cr') <= @maxCr
      ${env ? "AND r.id IN (SELECT recordId FROM creature_environments WHERE environment = @env)" : ""}
    ORDER BY json_extract(r.facets, '$.cr') DESC, r.name COLLATE NOCASE, r.ref
  `).iterate({ maxCr, ...(env ? { env } : {}) }) as IterableIterator<{ id: number; ref: string; name: string; cr: number; fromAdventure: number }>;
  const best: EncounterCandidate[] = [];
  for (const { id, ref, name, cr, fromAdventure } of rows) {
    if (best.length && cr < best[0]!.cr) break;
    const flag = flags.get(id) as { isNpc: 0 | 1; isNamedCreature: 0 | 1 };
    const candidate = { ref, name, cr, isNpc: flag.isNpc === 1, isNamedCreature: flag.isNamedCreature === 1,
      fromAdventure: Boolean(fromAdventure) };
    if (eligible(candidate)) best.push(candidate);
  }
  return best;
}

export interface BookStats {
  total: number;
  byKind: Partial<Record<BookKind, number>>;
  bySource: Record<string, number>;
}

export function bookStats(db: BookDb): BookStats {
  const byKind = db.prepare("SELECT kind, count(*) AS count FROM records GROUP BY kind ORDER BY kind")
    .all() as { kind: BookKind; count: number }[];
  const bySource = db.prepare("SELECT source, count(*) AS count FROM records GROUP BY source ORDER BY source")
    .all() as { source: string; count: number }[];
  return {
    total: byKind.reduce((total, row) => total + row.count, 0),
    byKind: Object.fromEntries(byKind.map(({ kind, count }) => [kind, count])),
    bySource: Object.fromEntries(bySource.map(({ source, count }) => [source, count])),
  };
}
