import { randomUUID } from "node:crypto";
import { API_BASE, ROUTES, type Campaign } from "@dmsp/shared";
import { afterEach, beforeEach, expect, it } from "vitest";
import { buildApp } from "../../core/app.js";
import { openDb } from "../../db/db.js";

let db: ReturnType<typeof openDb>;
let app: ReturnType<typeof buildApp>;
let path: string;

async function createCampaign() {
  const response = await app.inject({
    method: "POST", url: API_BASE + ROUTES.campaigns, payload: { name: "Test campaign" },
  });
  return response.json<Campaign>().id;
}

const combats = (id: string) => API_BASE + ROUTES.combats.replace(":campaignId", id);

beforeEach(async () => {
  db = openDb(":memory:");
  app = buildApp({ db, config: { port: 0, host: "localhost", appDataDir: ".", fivetoolsDataDir: null } });
  path = combats(await createCampaign());
});

afterEach(async () => {
  await app.close();
  db.close();
});

it("persists a seeded encounter, protects stale writes and isolates campaigns", async () => {
  const id = randomUUID();
  const url = path + "/" + id;
  const combatant = { id: randomUUID(), name: "Scout", initiative: 12, hp: 8, maxHp: 8 };
  const payload = { id, name: "Test encounter", combatants: [combatant] };
  const created = await app.inject({ method: "POST", url: path, payload });
  expect(created.statusCode, created.body).toBe(201);
  expect(created.json()).toMatchObject({ version: 0, round: 0, activeId: null, combatants: [{ ...combatant, conditions: [] }] });
  expect((await app.inject({ method: "POST", url: path, payload })).statusCode).toBe(409);
  expect((await app.inject(combats(await createCampaign()) + "/" + id)).statusCode).toBe(404);

  const state = {
    ...created.json(), round: 1, activeId: combatant.id,
    combatants: [{ ...combatant, hp: 5, conditions: [{ id: randomUUID(), name: "Prone", turns: 2 }] }],
  };
  const updated = await app.inject({ method: "PUT", url, payload: state });
  expect(updated.statusCode, updated.body).toBe(200);
  expect((await app.inject(url)).json()).toMatchObject({ ...state, version: 1, updatedAt: expect.any(String) });
  expect((await app.inject({ method: "PUT", url, payload: state })).statusCode).toBe(409);
  expect((await app.inject({ method: "PUT", url, payload: { ...state, version: 1, acted: [combatant.id] } })).statusCode).toBe(400);
  expect((await app.inject({ method: "PUT", url, payload: {
    ...state, version: 1, combatants: [{ ...combatant, hp: 9 }],
  } })).statusCode).toBe(400);
  expect(db.prepare("SELECT version FROM change_log WHERE table_name = 'combats' ORDER BY seq").all())
    .toEqual([{ version: 0 }, { version: 1 }]);
});

it("pages encounters without leaking them into another campaign", async () => {
  const ids = [randomUUID(), randomUUID()].sort();
  for (const id of ids) {
    expect((await app.inject({ method: "POST", url: path, payload: { id, name: "Test encounter" } })).statusCode).toBe(201);
  }
  const first = (await app.inject(path + "?limit=1")).json();
  expect(first).toMatchObject({ nextCursor: ids[0], items: [{ id: ids[0] }] });
  expect((await app.inject(path + "?limit=1&cursor=" + first.nextCursor)).json())
    .toMatchObject({ nextCursor: null, items: [{ id: ids[1] }] });
  expect((await app.inject(combats(await createCampaign()))).json()).toEqual({ items: [], nextCursor: null });
});

it("keeps the PC combat sheet and the campaign monster link of each combatant", async () => {
  const pc = { id: randomUUID(), name: "Nara", kind: "pc", initiative: 0, hp: 0, maxHp: 0, ac: 15, conditions: [],
    sheet: { initiativeBonus: 3, speed: "30 ft.", passivePerception: 14, spellSaveDc: 13, saves: { dex: 5, wis: 2 }, notes: "Fire resistance" } };
  const monster = { id: randomUUID(), name: "Bog troll 1", kind: "monster", initiative: 9, hp: 30, maxHp: 30, conditions: [],
    entityId: randomUUID(), ref: "creature/troll|mm" };
  const created = await app.inject({ method: "POST", url: path, payload: { id: randomUUID(), name: "Marsh", combatants: [pc, monster] } });
  expect(created.statusCode, created.body).toBe(201);
  expect(created.json().combatants).toEqual([pc, monster]);
  const invalid = { ...pc, id: randomUUID(), sheet: { saves: { dex: 99 } } };
  expect((await app.inject({ method: "POST", url: path, payload: { id: randomUUID(), name: "Bad", combatants: [invalid] } }))
    .statusCode).toBe(400);
});

it("keeps sides, reinforcements, groups, notes and monster resources instead of dropping them", async () => {
  const id = randomUUID();
  const group = randomUUID();
  const resources = [
    { id: "r0", name: "Fire Breath", kind: "recharge", max: 1, used: 1, recharge: 5, lastRoll: 3 },
    { id: "r1", name: "Spellcasting", kind: "slot", level: 1, max: 4, used: 2 },
    { id: "r2", name: "Teleport", kind: "uses", max: 3, used: 0 },
  ];
  const drake = { id: randomUUID(), name: "Ash drake", initiative: 12, hp: 30, maxHp: 30, side: "neutral", note: "Reskinned wyvern",
    group, resources, conditions: [] };
  const scout = { id: randomUUID(), name: "Scout", initiative: 0, hp: 8, maxHp: 8, side: "ally", waiting: true, group, conditions: [] };
  const created = await app.inject({ method: "POST", url: path, payload: { id, name: "Ash", combatants: [drake, scout] } });
  expect(created.statusCode, created.body).toBe(201);
  expect((await app.inject(path + "/" + id)).json().combatants).toEqual([drake, scout]);
  const bad = (change: object) => app.inject({ method: "PUT", url: path + "/" + id, payload: {
    ...created.json<object>(), combatants: [{ ...drake, ...change }],
  } });
  expect((await bad({ side: "friend" })).statusCode).toBe(400);
  expect((await bad({ resources: [{ ...resources[0], used: 2 }] })).statusCode).toBe(400);
  expect((await bad({ resources: [resources[0], { ...resources[2], id: "r0" }] })).statusCode).toBe(400);
  expect((await bad({ note: "x".repeat(201) })).statusCode).toBe(400);
});

it("deletes an encounter with the current version only", async () => {
  const id = randomUUID();
  await app.inject({ method: "POST", url: path, payload: { id, name: "Old fight", combatants: [] } });
  const url = path + "/" + id;
  expect((await app.inject({ method: "DELETE", url: url + "?version=3" })).statusCode).toBe(409);
  const removed = await app.inject({ method: "DELETE", url: url + "?version=0" });
  expect(removed.json()).toMatchObject({ id, version: 1, deletedAt: expect.any(String) });
  expect((await app.inject(url)).statusCode).toBe(404);
  expect((await app.inject(path)).json().items).toEqual([]);
  expect(db.prepare("SELECT version FROM change_log WHERE record_id = ? ORDER BY seq").all(id)).toEqual([{ version: 0 }, { version: 1 }]);
});

it("rejects more spent legendary actions than the creature has", async () => {
  const combatant = { id: randomUUID(), name: "Dragon", initiative: 1, hp: 9, maxHp: 9 };
  const create = (used: number) => app.inject({ method: "POST", url: path, payload: {
    id: randomUUID(), name: "Lair", combatants: [{ ...combatant, legendary: { max: 3, used } }],
  } });
  expect((await create(3)).statusCode).toBe(201);
  expect((await create(4)).statusCode).toBe(400);
});

it("lists fights without their roster and log when only a summary is asked for", async () => {
  const id = randomUUID();
  await app.inject({ method: "POST", url: path, payload: { id, name: "Mill bridge", combatants: [] } });
  const { items } = (await app.inject(path + "?summary=1&limit=20")).json();
  expect(items).toEqual([{
    id, name: "Mill bridge", round: 0, finished: false, version: 0, deletedAt: null,
    campaignId: expect.any(String), createdAt: expect.any(String), updatedAt: expect.any(String),
  }]);
});

it("keeps a real 0 initiative and one concentration save per damage source, and still accepts the older single DC", async () => {
  const pc = { id: randomUUID(), name: "Nara", kind: "pc", initiative: 0, rolled: true, hp: 9, maxHp: 20, conditions: [],
    concentration: { spell: "Bless", checks: [10, 12] } };
  const older = { id: randomUUID(), name: "Ivo", initiative: 0, hp: 9, maxHp: 20, conditions: [], concentration: { spell: "Bless", dc: 11 } };
  const created = await app.inject({ method: "POST", url: path, payload: { id: randomUUID(), name: "Mill", combatants: [pc, older] } });
  expect(created.statusCode, created.body).toBe(201);
  expect(created.json().combatants).toEqual([pc, older]);
});
