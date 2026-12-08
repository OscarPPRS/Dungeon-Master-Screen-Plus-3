import { randomUUID } from "node:crypto";
import { API_BASE, ROUTES, type Campaign } from "@dmsp/shared";
import { afterEach, beforeEach, expect, it } from "vitest";
import { buildApp } from "../../core/app.js";
import { openDb } from "../../db/db.js";

let db: ReturnType<typeof openDb>;
let app: ReturnType<typeof buildApp>;

async function campaignPath() {
  const response = await app.inject({
    method: "POST", url: API_BASE + ROUTES.campaigns, payload: { name: "Test campaign" },
  });
  expect(response.statusCode).toBe(201);
  return API_BASE + ROUTES.sessions.replace(":campaignId", response.json<Campaign>().id);
}

beforeEach(() => {
  db = openDb(":memory:");
  app = buildApp({ db, config: { port: 0, host: "localhost", appDataDir: ".", fivetoolsDataDir: null } });
});

afterEach(async () => {
  await app.close();
  db.close();
});

it("creates a draft, saves all eight Markdown notes and marks it ready for the table", async () => {
  const path = await campaignPath();
  const id = randomUUID();
  const created = await app.inject({ method: "POST", url: path, payload: { id, name: "Test session" } });
  expect(created.statusCode, created.body).toBe(201);
  const draft = created.json();
  expect(draft).toMatchObject({ id, status: "draft", version: 0, prep: {
    characters: "", opening: "", scenes: "", discoveries: "", locations: "", npcs: "", opposition: "", rewards: "",
  } });
  const gate = await app.inject({
    method: "POST",
    url: API_BASE + ROUTES.entities.replace(":campaignId", draft.campaignId),
    payload: { name: "Gate", type: "location", data: { kind: "landmark" } },
  });
  expect(gate.statusCode, gate.body).toBe(201);
  const prep = {
    characters: "Ask about the **party goal**.",
    opening: "## Opening",
    scenes: "- Talk at the gate",
    discoveries: "The gate opens at dawn.",
    locations: `@[Gate](entity:${gate.json().id})`,
    npcs: "The guard",
    opposition: "A wolf",
    rewards: "A map",
  };
  const url = path + "/" + id;
  const payload = { ...draft, status: "ready", prep };
  const updated = await app.inject({ method: "PUT", url, payload });
  expect(updated.statusCode, updated.body).toBe(200);
  expect(updated.json()).toMatchObject({ ...payload, version: 1, updatedAt: expect.any(String) });
  expect((await app.inject(url)).json()).toEqual(updated.json());
  expect((await app.inject(path)).json()).toMatchObject({ items: [{ id, status: "ready", version: 1 }] });
  expect((await app.inject(path)).json().items[0]).not.toHaveProperty("prep");

  const stale = await app.inject({ method: "PUT", url, payload });
  expect(stale.statusCode).toBe(409);
  expect(stale.json()).toMatchObject({ error: { code: "version_conflict" } });
  expect((await app.inject({ method: "PUT", url, payload: { ...payload, version: 1, prep: { opening: "Only one step" } } })).statusCode).toBe(400);
  expect((await app.inject({ method: "PUT", url, payload: { ...payload, version: 1, prep: { ...prep, opening: "x".repeat(20001) } } })).statusCode).toBe(400);
  expect((await app.inject({ method: "DELETE", url: url + "?version=0" })).statusCode).toBe(409);

  const deleted = await app.inject({ method: "DELETE", url: url + "?version=1" });
  expect(deleted.statusCode).toBe(200);
  expect(deleted.json()).toMatchObject({ version: 2, deletedAt: expect.any(String) });
  expect((await app.inject(url)).statusCode).toBe(404);
  expect((await app.inject(path)).json()).toEqual({ items: [], nextCursor: null });
  expect(db.prepare("SELECT version FROM change_log WHERE table_name = 'sessions' AND record_id = ? ORDER BY seq").all(id))
    .toEqual([{ version: 0 }, { version: 1 }, { version: 2 }]);
});

it("paginates summaries and isolates reads and writes by campaign", async () => {
  const path = await campaignPath();
  const other = await campaignPath();
  const ids = [randomUUID(), randomUUID()].sort();
  for (const id of ids) {
    expect((await app.inject({ method: "POST", url: path, payload: { id, name: "Test session" } })).statusCode).toBe(201);
  }
  const first = (await app.inject(path + "?limit=1")).json();
  expect(first).toMatchObject({ nextCursor: ids[0], items: [{ id: ids[0] }] });
  expect((await app.inject(path + "?limit=1&cursor=" + first.nextCursor)).json())
    .toMatchObject({ nextCursor: null, items: [{ id: ids[1] }] });
  expect((await app.inject(other)).json()).toEqual({ items: [], nextCursor: null });
  expect((await app.inject(other + "/" + ids[0])).statusCode).toBe(404);
  expect((await app.inject({ method: "DELETE", url: other + "/" + ids[0] + "?version=0" })).statusCode).toBe(404);
  expect((await app.inject({ method: "POST", url: other, payload: { id: ids[0], name: "Test session" } })).statusCode).toBe(409);
});
