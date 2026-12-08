import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { importBook } from "@dmsp/data-5e";
import { encounterCombat, type GeneratedEncounter, type GeneratedLoot } from "@dmsp/generators";
import { API_BASE } from "@dmsp/shared";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { buildApp } from "../../core/app.js";
import { openDb } from "../../db/db.js";

vi.mock("node:crypto", async importOriginal => ({
  ...await importOriginal<typeof import("node:crypto")>(),
  randomInt: (_min: number, max: number) => max - 1,
}));

const fixture = fileURLToPath(new URL("../../../../../packages/data-5e/fixtures", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "dmsp-encounters-"));
const group = { partySize: 4, partyLevel: 3 };
let app: ReturnType<typeof server>;
let withoutBooks: ReturnType<typeof server>;

function server(appDataDir: string) {
  const db = openDb(":memory:");
  const instance = buildApp({ db, config: { appDataDir, port: 0, host: "localhost", fivetoolsDataDir: null } });
  instance.addHook("onClose", async () => db.close());
  return instance;
}

beforeAll(() => {
  importBook({ dataDir: fixture, appDataDir: dir, log: () => {} });
  app = server(dir);
  withoutBooks = server(join(dir, "missing"));
});

afterAll(async () => {
  await app?.close();
  await withoutBooks?.close();
  rmSync(dir, { recursive: true, force: true });
});

async function post(instance: typeof app, path: string, payload: object, status = 200) {
  const result = await instance.inject({ method: "POST", url: path, payload });
  expect(result.statusCode, result.body).toBe(status);
  return result;
}

async function setup(instance: typeof app) {
  const campaign = await post(instance, API_BASE + "/campaigns", { name: "Test campaign" }, 201);
  const path = API_BASE + "/campaigns/" + campaign.json().id;
  const table = await post(instance, path + "/tables", {
    name: "Tracks", entries: [{ text: "Faint footprints", weight: 1 }, { text: "Fresh footprints", weight: 4 }],
  }, 201);
  const tableId = table.json().id as string;
  const parent = await post(instance, path + "/entities", {
    type: "location", name: "Forest", data: { kind: "region", zone: { biome: "forest", danger: "wild", tableIds: [tableId] } },
  }, 201);
  const child = await post(instance, path + "/entities", {
    type: "location", name: "Clearing", parentId: parent.json().id, data: { kind: "landmark", zone: { wealth: "wealthy" } },
  }, 201);
  return { path, options: { ...group, zoneId: child.json().id as string, tableId } };
}

it("generates from an inherited zone and transfers the preview through the C1 create API", async () => {
  const { path, options } = await setup(app);
  const preview = (await post(app, path + "/generate/encounter", { ...options, count: 2 })).json<GeneratedEncounter>();
  expect(preview).toMatchObject({
    profile: { biome: "forest", danger: "wild", wealth: "wealthy" },
    targetCr: 3, count: 2, bookAvailable: true,
    creature: { ref: "creature/hobgoblin|mm", cr: 0.5, hp: null },
    table: { entry: { text: "Fresh footprints" }, roll: 5, range: [2, 5] },
  });
  const combats = path + "/combats";
  expect((await app.inject(combats)).json().items).toEqual([]);

  const payload = encounterCombat(randomUUID(), preview.creature!, preview.count, 11, randomUUID);
  const created = (await post(app, combats, payload, 201)).json();
  expect(created).toMatchObject({
    id: payload.id, round: 0, activeId: null,
    combatants: [
      { name: "Hobgoblin 1", ref: "creature/hobgoblin|mm", hp: 11, maxHp: 11, initiative: 0 },
      { name: "Hobgoblin 2", ref: "creature/hobgoblin|mm", hp: 11, maxHp: 11, initiative: 0 },
    ],
  });
  await post(app, combats, payload, 409);
  expect((await app.inject(combats + "/" + payload.id)).json()).toEqual(created);
});

it("uses wealth and party settings for loot and validates campaign, table and creature filters", async () => {
  const { path, options } = await setup(app);
  const { path: foreign } = await setup(app);
  const loot = (await post(app, path + "/generate/loot", options)).json<GeneratedLoot>();
  expect(loot).toMatchObject({ gold: 81, item: { ref: "item/longsword|phb" }, table: { tableId: options.tableId } });
  await post(app, foreign + "/generate/loot", options, 404);
  await post(app, path + "/generate/loot", { ...options, tableId: randomUUID() }, 400);
  await post(app, path + "/generate/encounter", { ...options, count: 0 }, 400);
  const quiet = (await post(app, path + "/generate/encounter", {
    ...options, partyLevel: 1, partySize: 1, count: 2, danger: "safe",
  })).json<GeneratedEncounter>();
  expect(quiet).toMatchObject({ profile: { danger: "safe" }, targetCr: 0.0625, creature: null });
  const desert = await post(app, path + "/entities", {
    type: "location", name: "Desert", data: { kind: "region", zone: { biome: "desert" } },
  }, 201);
  const generate = (anyBiome: boolean) => post(app, path + "/generate/encounter", {
    ...group, zoneId: desert.json().id, count: 2, anyBiome,
  });
  expect((await generate(false)).json()).toMatchObject({ creature: null });
  expect((await generate(true)).json()).toMatchObject({ creature: { ref: "creature/hobgoblin|mm" } });
});

it("keeps coins and weighted tables available without a local bestiary", async () => {
  const { path, options } = await setup(withoutBooks);
  const encounter = (await post(withoutBooks, path + "/generate/encounter", { ...options, count: 2 })).json<GeneratedEncounter>();
  expect(encounter).toMatchObject({ bookAvailable: false, creature: null, table: { tableId: options.tableId } });
  const loot = (await post(withoutBooks, path + "/generate/loot", options)).json<GeneratedLoot>();
  expect(loot).toMatchObject({ bookAvailable: false, gold: 96, item: null, table: { tableId: options.tableId } });
  const defaults = (await post(withoutBooks, path + "/generate/loot", group)).json<GeneratedLoot>();
  expect(defaults).toMatchObject({ profile: { wealth: "modest" }, gold: 48, table: null });
});
