import { createHash, randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { API_BASE, ROUTES } from "@dmsp/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../core/app.js";
import { migrate, openDb, recordChange, type Db } from "../db/db.js";
import { MIGRATIONS } from "../db/migrations.js";

type Page = { cursor: string | null; hasMore: boolean; items: { table: string; record: { id: string; version: number } }[] };

let db: Db;
let app: ReturnType<typeof buildApp>;

function start(database: Db) {
  db = database;
  app = buildApp({ db, config: { port: 0, host: "localhost", appDataDir: ".", fivetoolsDataDir: null } });
}

afterEach(async () => {
  await app?.close();
  db?.close();
});

async function call<T>(method: "GET" | "POST" | "PUT", url: string, payload?: object, status = method === "POST" ? 201 : 200) {
  const response = await app.inject({ method, url: API_BASE + url, ...(payload && { payload }) });
  expect(response.statusCode, response.body).toBe(status);
  return response.json<T>();
}

const prep = { characters: "", opening: "", scenes: "", discoveries: "", locations: "", npcs: "", opposition: "", rewards: "" };

async function campaign() {
  const { id } = await call<{ id: string }>("POST", ROUTES.campaigns, { name: "Campaign" });
  const sessions = ROUTES.sessions.replace(":campaignId", id);
  return { id, sessions, changes: ROUTES.sync + "/changes?campaignId=" + id };
}

async function pullAll(changes: string, cursor: string, limit = 200) {
  let pages = 0;
  const items: Page["items"] = [];
  for (;;) {
    const page = await call<Page>("GET", changes + "&limit=" + limit + "&since=" + cursor);
    pages++;
    items.push(...page.items);
    cursor = page.cursor!;
    if (!page.hasMore) return { pages, items, cursor };
  }
}

describe("campaign-scoped change feed", () => {
  beforeEach(() => start(openDb(":memory:")));

  it("catches up with requests proportional to the campaign's own changes", async () => {
    const quiet = await campaign();
    const busy = await campaign();
    const busySession = randomUUID();
    await call("POST", busy.sessions, { id: busySession, name: "Busy" });
    const snapshot = await call<Page>("GET", quiet.changes);

    // 10,000 foreign changes, logged exactly as the routes do.
    db.transaction(() => {
      for (let version = 1; version <= 10_000; version++) recordChange(db, "sessions", busySession, version);
    })();
    const own = randomUUID();
    await call("POST", quiet.sessions, { id: own, name: "Tonight", prep });
    const caughtUp = await pullAll(quiet.changes, snapshot.cursor!);
    expect(caughtUp.pages).toBe(1);
    expect(caughtUp.items).toMatchObject([{ table: "sessions", record: { id: own } }]);

    // Exhausted pages jump to the observed head, so the next pull reads nothing.
    expect(await pullAll(quiet.changes, caughtUp.cursor)).toMatchObject({ pages: 1, items: [] });

    // Paging inside a campaign still resumes exactly after the last entry it read.
    for (let index = 0; index < 5; index++) {
      await call("PUT", quiet.sessions + "/" + own, { name: "Tonight " + index, status: "draft", prep, version: index });
    }
    const paged = await pullAll(quiet.changes, caughtUp.cursor, 2);
    expect(paged.pages).toBe(3);
    expect(paged.items.at(-1)).toMatchObject({ record: { id: own, version: 5 } });
  });

  it("keeps unscoped legacy entries visible and accepts changes committed during a pull", async () => {
    const first = await campaign();
    const second = await campaign();
    const id = randomUUID();
    await call("POST", first.sessions, { id, name: "Legacy", prep });
    const snapshot = await call<Page>("GET", first.changes);
    await call("PUT", first.sessions + "/" + id, { name: "Edited", status: "draft", prep, version: 0 });
    db.prepare("UPDATE change_log SET campaign_id = NULL WHERE record_id = ?").run(id);
    const legacy = await call<Page>("GET", first.changes + "&since=" + snapshot.cursor);
    expect(legacy.items).toMatchObject([{ record: { id, version: 1 } }]);
    // The other campaign scans the same unscoped entry but cannot read the record.
    const other = await call<Page>("GET", second.changes);
    expect((await call<Page>("GET", second.changes + "&since=" + other.cursor)).items).toEqual([]);

    await call("PUT", first.sessions + "/" + id, { name: "During pull", status: "draft", prep, version: 1 });
    expect((await call<Page>("GET", first.changes + "&since=" + legacy.cursor)).items)
      .toMatchObject([{ record: { id, version: 2 } }]);
  });
});

it("refuses a database migrated by a newer app without touching it", () => {
  const raw = new Database(":memory:");
  raw.pragma(`user_version = ${MIGRATIONS.length + 1}`);
  expect(() => migrate(raw)).toThrow("schema version");
  expect(raw.prepare("SELECT count(*) FROM sqlite_master").pluck().get()).toBe(0);
  raw.close();
});

it("migrates a database at version 8 with existing rows and keeps its cursors valid", async () => {
  const raw = new Database(":memory:");
  raw.pragma("foreign_keys = ON");
  for (const migration of MIGRATIONS.slice(0, 8)) raw.exec(migration);
  raw.pragma("user_version = 8");
  const now = new Date().toISOString();
  const campaignId = randomUUID();
  const sessionId = randomUUID();
  const removed = randomUUID();
  raw.prepare("INSERT INTO campaigns (id, created_at, updated_at, version, name) VALUES (?, ?, ?, 0, 'Old')").run(campaignId, now, now);
  raw.prepare("INSERT INTO sessions (id, campaign_id, created_at, updated_at, version, data) VALUES (?, ?, ?, ?, 0, ?)")
    .run(sessionId, campaignId, now, now, JSON.stringify({ name: "Old", status: "draft", prep }));
  const log = raw.prepare("INSERT INTO change_log (table_name, record_id, version, changed_at) VALUES (?, ?, 0, ?)");
  log.run("campaigns", campaignId, now);
  log.run("sessions", sessionId, now);
  log.run("sessions", removed, now);
  const globalTable = randomUUID();
  raw.prepare("INSERT INTO random_tables (id, campaign_id, created_at, updated_at, version, name, entries) VALUES (?, NULL, ?, ?, 0, 'Weather', '[]')")
    .run(globalTable, now, now);
  log.run("random_tables", globalTable, now);

  // A cursor issued before the migration: digest over the full log row as it was.
  const tables = [
    "campaigns", "entities", "name_cultures", "assets", "maps", "map_versions",
    "map_markers", "random_tables", "combats", "sessions",
    "world_calendars", "world_clocks", "world_events",
  ];
  const head = raw.prepare("SELECT * FROM change_log ORDER BY seq DESC LIMIT 1").get() as { seq: number };
  const digest = createHash("sha256").update(JSON.stringify([tables, campaignId, head.seq, head])).digest("hex");
  const oldCursor = `${head.seq}.${head.seq}.${digest}`;

  migrate(raw);
  expect(raw.prepare("SELECT record_id, campaign_id FROM change_log ORDER BY seq").all()).toEqual([
    { record_id: campaignId, campaign_id: campaignId },
    { record_id: sessionId, campaign_id: campaignId },
    { record_id: removed, campaign_id: null },
    { record_id: globalTable, campaign_id: null },
  ]);
  expect(raw.prepare("SELECT name, version FROM campaigns").all()).toEqual([{ name: "Old", version: 0 }]);
  expect(raw.prepare("SELECT version FROM sessions").all()).toEqual([{ version: 0 }]);
  start(raw);
  const changes = ROUTES.sync + "/changes?campaignId=" + campaignId;
  const sessions = ROUTES.sessions.replace(":campaignId", campaignId);
  await call("PUT", sessions + "/" + sessionId, { name: "New", status: "draft", prep, version: 0 });
  expect((await call<Page>("GET", changes + "&since=" + oldCursor)).items)
    .toMatchObject([{ table: "sessions", record: { id: sessionId, version: 1 } }]);
  expect(raw.prepare("SELECT campaign_id FROM change_log ORDER BY seq DESC LIMIT 1").get())
    .toEqual({ campaign_id: campaignId });
});
