import { randomUUID } from "node:crypto";
import type { RandomTable } from "@dmsp/generators";
import { API_BASE, ROUTES, type Campaign, type Entity } from "@dmsp/shared";
import { afterEach, beforeEach, expect, it } from "vitest";
import { buildApp } from "../../core/app.js";
import { openDb } from "../../db/db.js";

let db: ReturnType<typeof openDb>;
let app: ReturnType<typeof buildApp>;
const globalPath = API_BASE + ROUTES.tables;
const content = { name: "Road signs", entries: [{ text: "Tracks", weight: 2 }, { text: "Smoke", weight: 3 }] };

beforeEach(() => {
  db = openDb(":memory:");
  app = buildApp({ db, config: { port: 0, host: "localhost", appDataDir: ".", fivetoolsDataDir: null } });
});

afterEach(async () => {
  await app.close();
  db.close();
});

async function createTable(path: string) {
  const id = randomUUID();
  const response = await app.inject({ method: "POST", url: path, payload: { id, ...content } });
  expect(response.statusCode, response.body).toBe(201);
  expect(response.json()).toMatchObject({ id, version: 0 });
  return response.json<RandomTable>();
}

async function createCampaign() {
  const response = await app.inject({ method: "POST", url: API_BASE + ROUTES.campaigns, payload: { name: "Test campaign" } });
  expect(response.statusCode).toBe(201);
  return API_BASE + ROUTES.campaigns + "/" + response.json<Campaign>().id;
}

async function createEntity(campaign: string, payload: object) {
  const response = await app.inject({
    method: "POST", url: campaign + "/entities", payload: { name: "Test place", data: {}, ...payload },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<Entity>();
}

it("validates table data, paginates, and logs versioned writes and tombstones", async () => {
  const firstTable = await createTable(globalPath);
  const secondTable = await createTable(globalPath);
  const path = globalPath + "/" + firstTable.id;
  const firstPage = (await app.inject(globalPath + "?limit=1")).json();
  const secondPage = (await app.inject(globalPath + "?limit=1&cursor=" + firstPage.nextCursor)).json();
  expect([...firstPage.items, ...secondPage.items].map((table: RandomTable) => table.id))
    .toEqual([firstTable.id, secondTable.id].sort());
  expect(secondPage.nextCursor).toBeNull();

  const duplicate = await app.inject({ method: "POST", url: globalPath, payload: { ...content, id: firstTable.id } });
  expect(duplicate.statusCode).toBe(409);
  const invalid = await app.inject({ method: "PUT", url: path, payload: {
    ...content, version: 0, entries: [{ text: "Smoke", weight: 0 }],
  } });
  expect(invalid.statusCode).toBe(400);
  const update = await app.inject({ method: "PUT", url: path, payload: { ...firstTable, name: "Night signs" } });
  expect(update.json()).toMatchObject({ name: "Night signs", version: 1 });
  const stale = await app.inject({ method: "DELETE", url: path + "?version=0" });
  expect(stale.statusCode).toBe(409);
  expect(stale.json().error.code).toBe("version_conflict");
  const deleted = await app.inject({ method: "DELETE", url: path + "?version=1" });
  expect(deleted.json()).toMatchObject({ version: 2, deletedAt: expect.any(String) });
  expect((await app.inject(path)).statusCode).toBe(404);
  expect((await app.inject(globalPath + "?includeDeleted=true")).json().items).toHaveLength(2);
  expect(db.prepare("SELECT version FROM change_log WHERE table_name = 'random_tables' AND record_id = ? ORDER BY seq")
    .pluck().all(firstTable.id)).toEqual([0, 1, 2]);
});

it("returns checkable rolls and rejects mismatched versions and out-of-range tickets", async () => {
  const table = await createTable(globalPath);
  const url = globalPath + "/" + table.id + "/roll";
  const roll = (payload: object) => app.inject({ method: "POST", url, payload });
  const result = await roll({ roll: 3, version: 0 });
  expect(result.json()).toEqual({
    tableId: table.id, version: 0, roll: 3, totalWeight: 5, index: 1, range: [3, 5], entry: content.entries[1],
  });
  const random = (await roll({})).json();
  expect(random.roll).toBeGreaterThanOrEqual(random.range[0]);
  expect(random.roll).toBeLessThanOrEqual(random.range[1]);
  expect((await roll({ roll: random.roll, version: random.version })).json()).toEqual(random);
  expect((await roll({ roll: 6 })).statusCode).toBe(400);
  expect((await roll({ roll: 3, version: 1 })).statusCode).toBe(409);
});

it("resolves the existing zone hierarchy and returns only usable tables in priority order", async () => {
  const campaign = await createCampaign();
  const other = await createCampaign();
  const global = await createTable(globalPath);
  const local = await createTable(campaign + "/tables");
  const foreign = await createTable(other + "/tables");
  const deleted = await createTable(campaign + "/tables");
  await app.inject({ method: "DELETE", url: campaign + "/tables/" + deleted.id + "?version=0" });

  const unknown = randomUUID();
  const region = await createEntity(campaign, { type: "location", data: {
    kind: "region", zone: { biome: "glass-dunes", tableIds: [global.id, foreign.id, deleted.id, unknown] },
  } });
  const village = await createEntity(campaign, { type: "location", parentId: region.id, data: {
    kind: "settlement", zone: { wealth: "poor", tableIds: [local.id, global.id] },
  } });
  const note = await createEntity(campaign, { type: "document", parentId: village.id });
  const result = await app.inject(campaign + "/tables/zone/" + note.id);
  expect(result.statusCode).toBe(200);
  expect(result.json()).toMatchObject({
    profile: { biome: "glass-dunes", wealth: "poor", danger: "frontier", tableIds: [local.id, global.id, foreign.id, deleted.id, unknown] },
    tables: [local, global],
  });
  expect(result.json().profile).toEqual((await app.inject(campaign + "/entities/" + note.id + "/zone")).json());
  expect((await app.inject(campaign + "/tables")).json().items).toEqual([local]);
  expect((await app.inject(other + "/tables/zone/" + note.id)).statusCode).toBe(404);
  expect((await app.inject(campaign + "/tables/" + foreign.id)).statusCode).toBe(404);
  expect((await app.inject(globalPath + "/" + local.id)).statusCode).toBe(404);
});
