import { randomUUID } from "node:crypto";
import { API_BASE, ROUTES, type Campaign } from "@dmsp/shared";
import { afterEach, beforeEach, expect, it } from "vitest";
import { discoveries } from "./discoveries.js";
import { sessionJournal } from "./index.js";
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

it("closes and reopens a session while carrying only unrevealed clues once", async () => {
  const path = await campaignPath();
  const id = randomUUID();
  const draftId = randomUUID();
  const draft = (await app.inject({ method: "POST", url: path, payload: { id, name: "Old session" } })).json();
  const notes = "- Already known\n- Hidden gate\n- Hidden gate";
  const updated = (await app.inject({ method: "PUT", url: path + "/" + id, payload: {
    ...draft, prep: { ...draft.prep, discoveries: notes }, status: "ready",
    revealed: discoveries(notes).slice(0, 2).map(clue => ({ id: clue.id, at: new Date().toISOString() })),
    log: [{ id: randomUUID(), at: new Date().toISOString(), text: "Combat ended." }],
  } })).json();
  await app.inject({ method: "POST", url: path, payload: { id: draftId, name: "Existing draft",
    prep: { ...draft.prep, opening: "Arrive at the coast.", discoveries: "- Distant bells" } } });
  const url = path + "/" + id;
  const outcome = { summary: "Found a map.", xp: 100, xpNote: "", treasure: "Map · 10 gp", consequences: "" };
  const close = (version: number) => app.inject({ method: "POST", url: url + "/close",
    payload: { version, outcome, nextName: "Next session" } });
  const closed = await close(updated.version);
  expect(closed.statusCode, closed.body).toBe(200);
  expect(closed.json()).toMatchObject({ status: "played", outcome, log: updated.log, revealed: updated.revealed });
  expect((await app.inject(path + "/" + draftId)).json()).toMatchObject({
    name: "Existing draft", version: 1, prep: { opening: "Arrive at the coast.", discoveries: "- Distant bells\n- Hidden gate" },
  });
  const { version } = closed.json();
  expect((await app.inject({ method: "PUT", url, payload: { ...updated, version } })).statusCode).toBe(409);
  expect((await app.inject({ method: "DELETE", url: url + "?version=" + version })).statusCode).toBe(409);
  const reopened = await app.inject({ method: "POST", url: url + "/reopen", payload: { version } });
  expect(reopened.json()).toMatchObject({ status: "ready", outcome });
  expect((await close(reopened.json().version)).statusCode).toBe(200);
  expect((await app.inject(path + "/" + draftId)).json()).toMatchObject({ version: 1 });
});

it("keeps loot provenance, creates improvised NPCs once and serves the full journal", async () => {
  const path = await campaignPath();
  const campaignId = path.split("/").at(-2)!;
  const entities = API_BASE + ROUTES.entities.replace(":campaignId", campaignId);
  const gate = (await app.inject({ method: "POST", url: entities,
    payload: { name: "Gate", type: "location", data: { kind: "landmark" } } })).json();
  const id = randomUUID();
  const draft = (await app.inject({ method: "POST", url: path, payload: { id, name: "Bridge" } })).json();
  const at = new Date().toISOString();
  const npc = { id: randomUUID(), at, name: "Mara", line: "Ferry keeper who owes the guild", locationId: gate.id };
  const loot = { id: randomUUID(), at, item: "Silver ring", valueCp: 2500, source: "location", sourceId: gate.id,
    sourceLabel: "Gate", recipient: "Iria" };
  const saved = await app.inject({ method: "PUT", url: path + "/" + id, payload: { ...draft, status: "ready",
    improvised: [npc], loot: [loot], log: [{ id: randomUUID(), at, text: `@[Mara](entity:${npc.id}) · ferry keeper` }] } });
  expect(saved.statusCode, saved.body).toBe(200);
  expect(saved.json()).toMatchObject({ loot: [{ ...loot, quantity: 1 }], improvised: [npc] });
  const created = (await app.inject(entities + "/" + npc.id)).json();
  expect(created).toMatchObject({ type: "npc", name: "Mara", summary: npc.line, version: 0, data: { homeLocationId: gate.id } });

  // A deleted improvised NPC stays deleted when the session is saved again.
  expect((await app.inject({ method: "DELETE", url: entities + "/" + npc.id + "?version=0", payload: {} })).statusCode).toBe(200);
  const again = await app.inject({ method: "PUT", url: path + "/" + id, payload: { ...saved.json<object>(), name: "Bridge, again" } });
  expect(again.statusCode, again.body).toBe(200);
  expect((await app.inject(entities + "/" + npc.id)).statusCode).toBe(404);

  // Undo: dropping an untouched improvised NPC from the session removes its entry.
  const other = { ...npc, id: randomUUID(), name: "Tomas", locationId: null };
  const withOther = (await app.inject({ method: "PUT", url: path + "/" + id, payload: { ...again.json<object>(), improvised: [npc, other] } })).json<object>();
  expect((await app.inject(entities + "/" + other.id)).json()).toMatchObject({ data: { homeLocationId: null } });
  const undone = await app.inject({ method: "PUT", url: path + "/" + id, payload: { ...withOther, improvised: [npc] } });
  expect(undone.statusCode, undone.body).toBe(200);
  expect((await app.inject(entities + "/" + other.id)).statusCode).toBe(404);

  const bad = await app.inject({ method: "PUT", url: path + "/" + id, payload: { ...undone.json<object>(), loot: [{ ...loot, item: "" }] } });
  expect(bad.statusCode).toBe(400);
  const journal = await app.inject(path + "/journal");
  expect(journal.statusCode).toBe(200);
  expect(journal.json()).toMatchObject([{ id, name: "Bridge, again", loot: [{ item: "Silver ring" }], prep: { opening: "" } }]);
  expect((await app.inject(API_BASE + ROUTES.sessions.replace(":campaignId", randomUUID()) + "/journal")).statusCode).toBe(404);
});

it("keeps the session cast and linked combats through saves and closing, and rejects duplicates", async () => {
  const path = await campaignPath();
  const id = randomUUID();
  const draft = (await app.inject({ method: "POST", url: path, payload: { id, name: "Cast session" } })).json();
  expect(draft.cast).toBeUndefined();
  const cast = [randomUUID(), randomUUID()];
  const combats = [randomUUID()];
  const saved = await app.inject({ method: "PUT", url: path + "/" + id, payload: { ...draft, cast, combats } });
  expect(saved.statusCode, saved.body).toBe(200);
  expect(saved.json()).toMatchObject({ cast, combats, version: 1 });
  expect((await app.inject(path + "/" + id)).json()).toMatchObject({ cast, combats });
  const duplicate = await app.inject({ method: "PUT", url: path + "/" + id, payload: { ...saved.json<object>(), cast: [cast[0], cast[0]] } });
  expect(duplicate.statusCode).toBe(400);
  const outcome = { summary: "Done.", xp: 0, xpNote: "", treasure: "", consequences: "" };
  const closed = await app.inject({ method: "POST", url: path + "/" + id + "/close", payload: { version: 1, outcome } });
  expect(closed.statusCode, closed.body).toBe(200);
  expect(closed.json()).toMatchObject({ status: "played", cast, combats });
  expect((await app.inject(path + "/journal")).json()).toMatchObject([{ id, cast, combats }]);
});

it("breaks same-millisecond session ordering ties by insertion order (rowid) rather than UUID", async () => {
  const path = await campaignPath();
  const campaignId = path.split("/").at(-2)!;
  const firstId = "00000000-0000-4000-8000-000000000002";
  // Deliberately give the second draft a higher UUID than the third draft.
  const secondId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const thirdId = "00000000-0000-4000-8000-000000000001";
  const emptyPrep = {
    characters: "", opening: "", scenes: "", discoveries: "", locations: "", npcs: "", opposition: "", rewards: "",
  };

  expect((await app.inject({
    method: "POST", url: path,
    payload: { id: firstId, name: "Session 1", status: "ready", prep: { ...emptyPrep, discoveries: "- Secret passage" } },
  })).statusCode).toBe(201);
  expect((await app.inject({
    method: "POST", url: path, payload: { id: secondId, name: "Session 2" },
  })).statusCode).toBe(201);
  expect((await app.inject({
    method: "POST", url: path, payload: { id: thirdId, name: "Session 3" },
  })).statusCode).toBe(201);

  // Force identical created_at timestamps to simulate same-millisecond creation.
  db.prepare("UPDATE sessions SET created_at = ? WHERE campaign_id = ?").run("2026-01-01T00:00:00.000Z", campaignId);

  const outcome = { summary: "Session 1 done.", xp: 0, xpNote: "", treasure: "", consequences: "" };
  const closed = await app.inject({ method: "POST", url: `${path}/${firstId}/close`, payload: { version: 0, outcome } });
  expect(closed.statusCode, closed.body).toBe(200);

  // Unrevealed clue must carry to Session 2 (earlier rowid), NOT Session 3 (lower UUID).
  expect((await app.inject(`${path}/${secondId}`)).json()).toMatchObject({
    prep: { discoveries: "- Secret passage" },
  });
  expect((await app.inject(`${path}/${thirdId}`)).json()).toMatchObject({
    prep: { discoveries: "" },
  });

  // Journal order must also match insertion order.
  const journal = (await app.inject(`${path}/journal`)).json<{ id: string }[]>();
  expect(journal.map(entry => entry.id)).toEqual([firstId, secondId, thirdId]);
});

it("cuts generated journal lines at the note limit and never blocks saving a session that already holds a longer one", async () => {
  const path = await campaignPath();
  const campaignId = path.split("/").at(-2)!;
  const id = randomUUID();
  const { prep } = (await app.inject({ method: "POST", url: path, payload: { id, name: "Long road" } })).json();
  const travel = Array.from({ length: 2000 }, (_, day) => `Day ${day + 1}: fog`).join("; ");
  const journal = sessionJournal(db, campaignId, id);
  journal.write([{ id: randomUUID(), at: new Date().toISOString(), text: travel }]);
  const url = path + "/" + id;
  const saved = (await app.inject(url)).json();
  expect(saved.log[0].text.length).toBeLessThanOrEqual(20000);
  expect(saved.log[0].text).toMatch(/: fog …$/);
  const save = (log: object[], version: number) =>
    app.inject({ method: "PUT", url, payload: { name: "Long road", status: "ready", prep, log, version } });
  expect((await save(saved.log, 1)).statusCode).toBe(200);

  // A line written before the cut existed stays as it was and later saves still pass.
  const legacy = { ...saved.log[0], text: travel };
  db.prepare("UPDATE sessions SET data = json_set(data, '$.log[0].text', ?) WHERE id = ?").run(travel, id);
  const note = { id: randomUUID(), at: new Date().toISOString(), text: "Camp by the ford" };
  const kept = await save([legacy, note], 2);
  expect(kept.statusCode, kept.body).toBe(200);
  expect(kept.json().log).toEqual([legacy, note]);
  expect((await save([legacy, { ...note, text: "x".repeat(20001) }], 3)).statusCode).toBe(400);
});
