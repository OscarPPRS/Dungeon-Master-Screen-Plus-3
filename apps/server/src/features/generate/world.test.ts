import { randomUUID } from "node:crypto";
import { API_BASE, Entity, type Campaign, type NameCulture } from "@dmsp/shared";
import { afterEach, beforeEach, expect, it } from "vitest";
import { buildApp } from "../../core/app.js";
import { openDb } from "../../db/db.js";

let db: ReturnType<typeof openDb>;
let app: ReturnType<typeof buildApp>;

beforeEach(() => {
  db = openDb(":memory:");
  app = buildApp({ db, config: { port: 0, host: "localhost", appDataDir: ".", fivetoolsDataDir: null } });
});
afterEach(async () => {
  await app.close();
  db.close();
});

const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload });

async function campaignPath() {
  const response = await post(API_BASE + "/campaigns", { name: "Test campaign" });
  expect(response.statusCode).toBe(201);
  return API_BASE + "/campaigns/" + response.json<Campaign>().id;
}

it("inherits tables and culture without preview writes, then reserves a name atomically on save", async () => {
  const campaign = await campaignPath();
  const cultureResponse = await post(campaign + "/name-cultures", { name: "Test culture", lists: { given: ["Evin Alder"] } });
  expect(cultureResponse.statusCode).toBe(201);
  const culture = cultureResponse.json<NameCulture>();
  const tableResponse = await post(campaign + "/tables", {
    name: "Local rumours", entries: [{ weight: 1, text: "The mill has started running at night." }],
  });
  const table = tableResponse.json<{ id: string }>();
  const region = (await post(campaign + "/entities", { type: "location", name: "Test region",
    data: { kind: "region", zone: { nameCultureId: culture.id, tableIds: [table.id], biome: "swamp" } },
  })).json<{ id: string }>();
  const home = (await post(campaign + "/entities", { type: "location", name: "Test hamlet",
    parentId: region.id, data: { kind: "settlement", zone: { civilization: "hamlet" } },
  })).json<{ id: string }>();

  const path = campaign + "/generate/world";
  const countChanges = () => db.prepare("SELECT count(*) FROM change_log").pluck().get();
  const before = countChanges();
  const preview = await post(path + "/preview", { kind: "npc", parentId: home.id });
  expect(preview.statusCode, preview.body).toBe(200);
  expect(preview.json()).toMatchObject({
    draft: { type: "npc", name: "Evin Alder", parentId: home.id, data: { homeLocationId: home.id },
      body: "The mill has started running at night." },
    profile: { biome: "swamp", civilization: "hamlet" },
    cultureName: { name: "Evin Alder", cultureId: culture.id },
  });
  expect(countChanges()).toBe(before);
  const payload = { ...preview.json(), id: randomUUID() };
  const saved = await post(path + "/save", payload);
  expect(saved.statusCode, saved.body).toBe(201);
  expect(Entity.parse(saved.json()).parentId).toBe(home.id);
  expect(countChanges()).toBe(Number(before) + 2);
  expect((await post(path + "/save", payload)).json()).toEqual(saved.json());
  expect((await post(path + "/save", { ...payload, id: randomUUID() })).statusCode).toBe(409);
  expect(countChanges()).toBe(Number(before) + 2);
  expect((await app.inject(campaign + "/name-cultures/" + culture.id)).json()).toMatchObject({ used: ["Evin Alder"] });
  expect((await post(path + "/preview", { kind: "npc", parentId: home.id })).json().cultureName).toBeNull();

  const foreign = await campaignPath() + "/generate/world";
  expect((await post(foreign + "/preview", { kind: "npc", parentId: home.id })).statusCode).toBe(404);
  expect((await post(foreign + "/save", { ...payload, id: randomUUID() })).statusCode).toBe(404);
});

it("generates valid settlements and shops at the campaign root without tables or a catalogue", async () => {
  const campaign = await campaignPath();
  for (const kind of ["settlement", "shop", "npc"]) {
    const path = campaign + "/generate/world";
    const preview = await post(path + "/preview", { kind, parentId: null });
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json()).toMatchObject({ draft: { body: "", parentId: null }, cultureName: null });
    const saved = await post(path + "/save", { ...preview.json(), id: randomUUID() });
    expect(saved.statusCode, saved.body).toBe(201);
    const entity = Entity.parse(saved.json());
    if (entity.type === "location") expect(entity.data).toMatchObject({ kind: "settlement", zone: { civilization: "hamlet" } });
    if (entity.type === "shop") expect(entity.data.inventory[0]).toMatchObject({ ref: null });
  }
});

it("rejects invalid, foreign, or deleted homeLocationId, factionId, and ownerId on /generate/world/save", async () => {
  const campaign = await campaignPath();
  const otherCampaign = await campaignPath();
  const path = campaign + "/generate/world";

  const localLocation = (await post(campaign + "/entities", {
    type: "location", name: "Local town", data: { kind: "settlement" },
  })).json<{ id: string }>();
  const foreignLocation = (await post(otherCampaign + "/entities", {
    type: "location", name: "Foreign town", data: { kind: "settlement" },
  })).json<{ id: string }>();
  const deletedFaction = (await post(campaign + "/entities", {
    type: "faction", name: "Fallen order", data: {},
  })).json<{ id: string; version: number }>();
  expect((await app.inject({
    method: "DELETE", url: `${campaign}/entities/${deletedFaction.id}?version=${deletedFaction.version}`,
  })).statusCode).toBe(200);
  const foreignFaction = (await post(otherCampaign + "/entities", {
    type: "faction", name: "Other guild", data: {},
  })).json<{ id: string }>();

  const npcPreview = (await post(path + "/preview", { kind: "npc", parentId: null })).json<{
    draft: { type: "npc"; data: Record<string, unknown> } & Record<string, unknown>;
    cultureName: null;
  }>();

  // Foreign homeLocationId rejected.
  const foreignHome = await post(path + "/save", {
    id: randomUUID(),
    cultureName: null,
    draft: { ...npcPreview.draft, data: { ...npcPreview.draft.data, homeLocationId: foreignLocation.id } },
  });
  expect(foreignHome.statusCode, foreignHome.body).toBe(400);
  expect(foreignHome.json()).toMatchObject({ error: { code: "validation_error", message: expect.stringMatching(/homeLocationId/) } });

  // Deleted factionId rejected.
  const delFaction = await post(path + "/save", {
    id: randomUUID(),
    cultureName: null,
    draft: { ...npcPreview.draft, data: { ...npcPreview.draft.data, homeLocationId: localLocation.id, factionId: deletedFaction.id } },
  });
  expect(delFaction.statusCode, delFaction.body).toBe(400);
  expect(delFaction.json()).toMatchObject({ error: { code: "validation_error", message: expect.stringMatching(/factionId/) } });

  // Foreign factionId rejected.
  const badFaction = await post(path + "/save", {
    id: randomUUID(),
    cultureName: null,
    draft: { ...npcPreview.draft, data: { ...npcPreview.draft.data, factionId: foreignFaction.id } },
  });
  expect(badFaction.statusCode, badFaction.body).toBe(400);
  expect(badFaction.json()).toMatchObject({ error: { code: "validation_error", message: expect.stringMatching(/factionId/) } });

  // Non-NPC ownerId on generated shop rejected.
  const shopPreview = (await post(path + "/preview", { kind: "shop", parentId: null })).json<{
    draft: { type: "shop"; data: Record<string, unknown> } & Record<string, unknown>;
    cultureName: null;
  }>();
  const badOwner = await post(path + "/save", {
    id: randomUUID(),
    cultureName: null,
    draft: { ...shopPreview.draft, data: { ...shopPreview.draft.data, ownerId: localLocation.id } },
  });
  expect(badOwner.statusCode, badOwner.body).toBe(400);
  expect(badOwner.json()).toMatchObject({ error: { code: "validation_error", message: expect.stringMatching(/ownerId/) } });
});
