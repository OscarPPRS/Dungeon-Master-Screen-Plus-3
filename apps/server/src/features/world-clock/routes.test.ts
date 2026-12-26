import { randomUUID } from "node:crypto";
import { API_BASE, type Campaign, type Entity } from "@dmsp/shared";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../core/app.js";
import { migrate, openDb } from "../../db/db.js";
import { MIGRATIONS } from "../../db/migrations.js";

let db: ReturnType<typeof openDb>;
let app: ReturnType<typeof buildApp>;
let campaign: Campaign;
let campaignPath: string;
let world: string;
const campaigns = API_BASE + "/campaigns";
const months = [{ name: "Ember", days: 2 }, { name: "Mist", days: 3 }];

function post(url: string, payload: object) {
  return app.inject({ method: "POST", url, payload });
}

async function entity(type: "faction" | "threat" | "document") {
  const response = await post(campaignPath + "/entities", { type, name: "The Keepers", data: {} });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<Entity>();
}

beforeEach(async () => {
  db = openDb(":memory:");
  app = buildApp({ db, config: { port: 0, host: "localhost", appDataDir: ".", fivetoolsDataDir: null } });
  const result = await post(campaigns, { name: "Glass Coast", currentDate: "After the first frost" });
  expect(result.statusCode).toBe(201);
  campaign = result.json<Campaign>();
  campaignPath = campaigns + "/" + campaign.id;
  world = campaignPath + "/world";
});

afterEach(async () => {
  await app.close();
  db.close();
});

describe("living world", () => {
  it("preserves free dates until an explicit configuration, advances across months and years, then can return to free text", async () => {
    const calendar = world + "/calendar";
    expect((await app.inject(calendar)).json()).toEqual({
      version: 0, currentDate: "After the first frost", months: null, date: null,
    });
    expect((await post(calendar, { action: "advance", days: 1, version: 0 })).statusCode).toBe(400);
    const configAction = { action: "configure", months, date: { year: 7, month: 1, day: 2 }, version: 0 };
    expect((await post(calendar, { ...configAction, date: { year: 7, month: 1, day: 3 } })).statusCode).toBe(400);
    const configured = await post(calendar, configAction);
    expect(configured.statusCode, configured.body).toBe(200);
    expect(configured.json()).toMatchObject({ version: 1, currentDate: "2 Ember 7", months });

    const writes = await Promise.all([1, 1].map(days => post(calendar, { action: "advance", days, version: 1 })));
    expect(writes.map(write => write.statusCode).sort()).toEqual([200, 409]);
    expect(writes.find(write => write.statusCode === 200)!.json()).toMatchObject({ currentDate: "1 Mist 7", version: 2 });
    expect((await post(calendar, { action: "advance", days: 8, version: 2 })).json()).toMatchObject({
      currentDate: "1 Ember 9", date: { year: 9, month: 1, day: 1 }, version: 3,
    });
    const overwrite = await app.inject({
      method: "PUT", url: campaignPath, payload: { name: "Renamed", version: 3, currentDate: "Wrong date" },
    });
    expect(overwrite.statusCode).toBe(400);
    const rename = await app.inject({ method: "PUT", url: campaignPath, payload: { name: "Renamed", version: 3 } });
    expect(rename.json()).toMatchObject({ name: "Renamed", currentDate: "9/1/1", version: 4 });

    const free = await post(calendar, { action: "free_date", date: "At dawn", version: 4 });
    expect(free.json()).toEqual({ version: 5, currentDate: "At dawn", date: null, months: null });
    expect((await app.inject(campaignPath)).json()).toMatchObject({ currentDate: "At dawn", version: 5 });
    const results = (await app.inject(world + "/events")).json();
    expect(results.items.map((event: { kind: string }) => event.kind)).toEqual([
      "calendar_configured", "date_advanced", "date_advanced", "calendar_configured",
    ]);
    expect(results.items[3].detail).toEqual({
      before: "After the first frost", after: "2 Ember 7", previousMonths: null, months,
    });
    expect(db.prepare("SELECT version FROM change_log WHERE table_name = 'world_calendars' ORDER BY seq").pluck().all()).toEqual([0, 1]);
  });

  it("creates and adjusts campaign-scoped clocks, bounds progress, and preserves archived history", async () => {
    const faction = await entity("faction");
    const threat = await entity("threat");
    const document = await entity("document");
    const base = world + "/entities/" + faction.id;
    const clocks = base + "/clocks";
    const clock = { id: randomUUID(), name: "Break the seal", segments: 2 };
    expect((await post(world + "/entities/" + document.id + "/clocks", clock)).statusCode).toBe(404);
    const foreign = (await post(campaigns, { name: "Other campaign" })).json<Campaign>();
    expect((await post(campaigns + "/" + foreign.id + "/world/entities/" + faction.id + "/clocks", clock)).statusCode).toBe(404);
    expect((await post(clocks, clock)).statusCode).toBe(201);
    expect((await post(clocks, clock)).statusCode).toBe(409);
    expect((await post(world + "/entities/" + threat.id + "/clocks", { ...clock, id: randomUUID() })).statusCode).toBe(201);
    const actions = "/" + clock.id + "/actions";
    expect((await post(world + "/entities/" + threat.id + "/clocks" + actions, {
      action: "adjust", delta: 1, version: 0,
    })).statusCode).toBe(404);
    const adjust = (delta: number, version: number) => post(clocks + actions, { action: "adjust", delta, version });
    expect((await adjust(-1, 0)).statusCode).toBe(400);
    expect((await adjust(1, 0)).json()).toMatchObject({ filled: 1, version: 1 });
    expect((await adjust(1, 0)).statusCode).toBe(409);
    expect((await adjust(1, 1)).json()).toMatchObject({ filled: 2, version: 2 });
    expect((await adjust(1, 2)).statusCode).toBe(400);
    expect((await adjust(-1, 2)).json()).toMatchObject({ filled: 1, version: 3 });
    expect((await post(clocks + actions, { action: "archive", version: 3 })).json()).toMatchObject({
      version: 4, deletedAt: expect.any(String),
    });
    expect((await app.inject(clocks)).json().items).toEqual([]);
    const newest = (await app.inject(base + "/events?limit=1")).json();
    expect(newest.items[0]).toMatchObject({
      kind: "clock_archived", worldDate: "After the first frost", clockId: clock.id,
      detail: { before: { filled: 1, segments: 2 }, after: null },
    });
    const earlier = (await app.inject(base + "/events?cursor=" + newest.nextCursor)).json();
    expect(earlier.items.map((event: { kind: string }) => event.kind)).toEqual([
      "clock_adjusted", "clock_adjusted", "clock_adjusted", "clock_created",
    ]);
    expect(db.prepare("SELECT version FROM change_log WHERE table_name = 'world_clocks' AND record_id = ? ORDER BY seq")
      .pluck().all(clock.id)).toEqual([0, 1, 2, 3, 4]);
    expect(db.prepare("SELECT count(*) FROM change_log WHERE table_name = 'world_events'").pluck().get()).toBe(6);
  });

  it("rolls back the calendar, campaign version and change log when recording history fails", async () => {
    db.exec(`CREATE TRIGGER reject_event BEFORE INSERT ON world_events BEGIN SELECT RAISE(ABORT, 'test failure'); END`);
    const changed = await post(world + "/calendar", {
      action: "configure", months, date: { year: 1, month: 1, day: 1 }, version: 0,
    });
    expect(changed.statusCode).toBe(500);
    expect((await app.inject(world + "/calendar")).json()).toMatchObject({
      version: 0, currentDate: "After the first frost", months: null,
    });
    expect(db.prepare("SELECT table_name FROM change_log ORDER BY seq").pluck().all()).toEqual(["campaigns"]);
  });

  it("migrates a pre-V1 campaign without rewriting its free-form date", () => {
    const previousDb = new Database(":memory:");
    try {
      for (const sql of MIGRATIONS.slice(0, 6)) previousDb.exec(sql);
      previousDb.pragma("user_version = 6");
      previousDb.prepare(`
        INSERT INTO campaigns (id, name, created_at, updated_at, current_date, version)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(campaign.id, campaign.name, campaign.createdAt, campaign.updatedAt, campaign.currentDate, 9);
      migrate(previousDb);
      expect(previousDb.prepare('SELECT "current_date", version FROM campaigns').get()).toEqual({
        current_date: campaign.currentDate, version: 9,
      });
      expect(previousDb.prepare("SELECT * FROM world_calendars").all()).toEqual([]);
      expect(previousDb.pragma("user_version", { simple: true })).toBe(MIGRATIONS.length);
    } finally {
      previousDb.close();
    }
  });
});

it("advances rest hours across midnight and rolls back travel when a clock version is stale", async () => {
  const calendar = world + "/calendar";
  const sessionId = randomUUID();
  const sessions = campaignPath + "/sessions";
  expect((await post(sessions, { id: sessionId, name: "Return to the bridge" })).statusCode).toBe(201);
  expect((await post(calendar, { action: "configure", months,
    date: { year: 7, month: 1, day: 2 }, version: 0 })).statusCode).toBe(200);
  const faction = await entity("faction");
  const clocks = world + "/entities/" + faction.id + "/clocks";
  const id = randomUUID();
  expect((await post(clocks, { id, name: "Patrol departs", segments: 3 })).statusCode).toBe(201);
  const action = calendar + "/activity";
  const rest = await post(action, { activity: "longRest", version: 1, sessionId, minutes: 480,
    language: "es", clocks: [{ id, version: 0 }] });
  expect(rest.statusCode, rest.body).toBe(200);
  expect(rest.json()).toMatchObject({ currentDate: "2 Ember 7, 08:00", version: 2 });
  const places = await Promise.all(["Hill", "Bridge"].map(name =>
    post(campaignPath + "/entities", { type: "location", name, data: { kind: "landmark" } })));
  const [origin, destination] = places.map(response => response.json<Entity>());
  const travel = { activity: "travel", originId: origin!.id, destinationId: destination!.id,
    version: 2, sessionId, minutes: 1020, clocks: [{ id, version: 0 }] };
  expect((await post(action, travel)).statusCode).toBe(409);
  expect((await app.inject(calendar)).json()).toEqual(rest.json());
  const travelled = await post(action, { ...travel, clocks: [{ id, version: 1 }] });
  expect(travelled.statusCode, travelled.body).toBe(200);
  expect(travelled.json()).toMatchObject({ currentDate: "1 Mist 7, 01:00", version: 3 });
  expect((await app.inject(clocks)).json()).toMatchObject({ items: [{ id, filled: 2 }] });
  const session = (await app.inject(sessions + "/" + sessionId)).json();
  expect(session.log.map((entry: { text: string }) => entry.text)).toEqual([
    "Descanso largo (8 horas)", "Travel from Hill to Bridge (17 hours)",
  ]);
  const last = (await app.inject(world + "/events")).json().items[0];
  expect(last).toMatchObject({
    kind: "party_activity", detail: { activity: "travel", minutes: 1020, sessionId },
  });
  const undone = await post(world + "/events/" + last.id + "/undo", {});
  expect(undone.statusCode, undone.body).toBe(200);
  expect((await app.inject(calendar)).json()).toMatchObject({ currentDate: "2 Ember 7, 08:00", version: 4 });
  expect((await app.inject(clocks)).json()).toMatchObject({ items: [{ id, filled: 1 }] });
  expect((await app.inject(sessions + "/" + sessionId)).json().log).toEqual(session.log.slice(0, 1));
  expect((await post(world + "/events/" + last.id + "/undo", {})).statusCode).toBe(409);
});

it("rolls travel weather and watch checks, announces dated events once and undoes both journal entries", async () => {
  const calendar = world + "/calendar";
  const sessionId = randomUUID();
  expect((await post(campaignPath + "/sessions", { id: sessionId, name: "On the road" })).statusCode).toBe(201);
  expect((await post(calendar, { action: "configure", months, date: { year: 7, month: 1, day: 1 }, version: 0 })).statusCode).toBe(200);
  const places = await Promise.all(["Hill", "Bridge"].map(name =>
    post(campaignPath + "/entities", { type: "location", name, data: { kind: "landmark", zone: { biome: "desert" } } })));
  const [origin, destination] = places.map(response => response.json<Entity>());
  const npc = await post(campaignPath + "/entities", { type: "npc", name: "Quillwen", data: {
    dates: [{ id: randomUUID(), kind: "birth", label: "", date: { year: 7, month: 1, day: 2 } }],
  } });
  expect(npc.statusCode, npc.body).toBe(201);
  const travel = {
    activity: "travel", originId: origin!.id, destinationId: destination!.id, version: 1, sessionId, minutes: 2880,
    weather: true, checks: { watches: 4, chance: 6, die: 6 },
  };
  expect((await post(calendar + "/activity", { ...travel, checks: { watches: 4, chance: 7, die: 6 } })).statusCode).toBe(400);
  const response = await post(calendar + "/activity", travel);
  expect(response.statusCode, response.body).toBe(200);
  const result = response.json();
  expect(result.currentDate).toBe("1 Mist 7");
  expect(result.travel.weather.map((day: { date: string }) => day.date)).toEqual(["1 Ember 7", "2 Ember 7"]);
  expect(result.travel.checks).toEqual({ watches: 4, chance: 6, die: 6, total: 8 });
  expect(result.travel.encounters).toHaveLength(8);
  expect(result.travel.encounters[2].label).toBe("1 Ember 7, first night watch");
  expect(result.reached).toEqual([expect.objectContaining({ entityName: "Quillwen", kind: "birth", date: "2 Ember 7" })]);
  const log = (await app.inject(campaignPath + "/sessions/" + sessionId)).json().log;
  expect(log).toHaveLength(2);
  expect(log[0].text).toContain("Weather: 1 Ember 7: ");
  expect(log[0].text).toContain("Watch checks (6 on d6, 8 rolls): 8 encounters");
  expect(log[1].text).toBe("Dates reached: Birth, Quillwen (2 Ember 7)");
  const dates = (await app.inject(calendar + "/dates")).json();
  expect(dates).toMatchObject({ today: 32, items: [{ entityName: "Quillwen", ordinal: 31, dateLabel: "2 Ember 7" }] });
  // Weather is deterministic per campaign and day.
  const last = (await app.inject(world + "/events")).json().items[0];
  expect((await post(world + "/events/" + last.id + "/undo", {})).statusCode).toBe(200);
  expect((await app.inject(campaignPath + "/sessions/" + sessionId)).json().log).toEqual([]);
  const again = (await post(calendar + "/activity", { ...travel, version: 3, checks: undefined })).json();
  expect(again.travel.weather).toEqual(result.travel.weather);
  expect(again.travel.checks).toBeNull();
  // Advancing further does not announce the same birth again; a manual advance logs into the open session.
  const advanced = (await post(calendar, { action: "advance", days: 1, version: 4 })).json();
  expect(advanced.reached).toBeUndefined();
  await post(campaignPath + "/entities", { type: "threat", name: "Cult", data: {
    dates: [{ id: randomUUID(), kind: "deadline", label: "Ritual", date: { year: 7, month: 2, day: 3 } }],
  } });
  const manual = (await post(calendar, { action: "advance", days: 2, version: 5, language: "es" })).json();
  expect(manual.reached).toEqual([expect.objectContaining({ entityName: "Cult", label: "Ritual" })]);
  expect((await app.inject(campaignPath + "/sessions/" + sessionId)).json().log.at(-1).text)
    .toBe("Fechas alcanzadas: Fecha límite Ritual, Cult (3 Mist 7)");
  expect((await app.inject(world + "/events")).json().items[0]).toMatchObject({ kind: "dates_reached" });
});
