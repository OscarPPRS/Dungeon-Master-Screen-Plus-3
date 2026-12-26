import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { CAMPAIGN_SCOPED_TABLES } from "../sync/migration.js";
import { MIGRATIONS } from "./migrations.js";

export type Db = Database.Database;

/** Opens (or creates) the database and applies pending migrations. Use ":memory:" in tests. */
export function openDb(file: string): Db {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  try {
    assertKnownVersion(db);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    migrate(db);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

/** An older app must not write to a database that a newer one has already migrated. */
function assertKnownVersion(db: Db): number {
  const current = db.pragma("user_version", { simple: true }) as number;
  if (current > MIGRATIONS.length) {
    throw new Error(`The database is at schema version ${current}, but this app only knows ${MIGRATIONS.length}. Update the app.`);
  }
  return current;
}

export function migrate(db: Db): void {
  const current = assertKnownVersion(db);
  for (let i = current; i < MIGRATIONS.length; i++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[i]!);
      db.pragma(`user_version = ${i + 1}`);
    })();
  }
}

const scopedTables = new Set<string>(CAMPAIGN_SCOPED_TABLES);
const scopeLookups = new WeakMap<Db, Map<string, Database.Statement>>();

function campaignScope(db: Db, table: string, recordId: string): string | null {
  if (table === "campaigns") return recordId;
  if (!scopedTables.has(table)) return null;
  let lookups = scopeLookups.get(db);
  if (!lookups) scopeLookups.set(db, lookups = new Map());
  let lookup = lookups.get(table);
  if (!lookup) lookups.set(table, lookup = db.prepare(`SELECT campaign_id FROM ${table} WHERE id = ?`).pluck());
  return lookup.get(recordId) as string | null | undefined ?? null;
}

/**
 * Every write to a synced table must call this inside the same transaction, after writing the row:
 * the entry takes the row's campaign, so a tablet only reads the changes of its own campaign.
 */
export function recordChange(db: Db, table: string, recordId: string, version: number): void {
  db.prepare("INSERT INTO change_log (table_name, record_id, version, changed_at, campaign_id) VALUES (?, ?, ?, ?, ?)")
    .run(table, recordId, version, new Date().toISOString(), campaignScope(db, table, recordId));
}
