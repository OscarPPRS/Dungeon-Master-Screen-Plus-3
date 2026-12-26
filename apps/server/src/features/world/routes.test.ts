import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { API_BASE, newSyncFields, type Campaign, type Entity, type NameCulture } from "@dmsp/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../core/app.js";
import { openDb } from "../../db/db.js";

function tinyPng() {
  const chunk = (type: string, data: Buffer) => {
    const bytes = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    const checksum = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    checksum.writeUInt32BE(crc32(bytes));
    return Buffer.concat([length, bytes, checksum]);
  };
  const ihdr = Buffer.from([0, 0, 0, 2, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.alloc(7))), chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function uploadPng(targetApp: ReturnType<typeof buildApp>, campaignId: string) {
  const boundary = "world-test-boundary";
  const assetId = randomUUID();
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="id"\r\n\r\n${assetId}\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="test.png"\r\nContent-Type: image/png\r\n\r\n`),
    tinyPng(), Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const response = await targetApp.inject({
    method: "POST",
    url: `${API_BASE}/campaigns/${campaignId}/assets`,
    payload,
    headers: { "content-type": "multipart/form-data; boundary=" + boundary },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string; version: number }>();
}

let db: ReturnType<typeof openDb>;
let app: ReturnType<typeof buildApp>;
const campaigns = API_BASE + "/campaigns";
let entities: string;
let cultures: string;
let campaign: Campaign;

beforeEach(async () => {
  db = openDb(":memory:");
  app = buildApp({ db, config: { port: 0, host: "localhost", appDataDir: ".", fivetoolsDataDir: null } });
  const result = await app.inject({ method: "POST", url: campaigns, payload: { name: "Glass Coast" } });
  expect(result.statusCode).toBe(201);
  campaign = result.json<Campaign>();
  entities = `${campaigns}/${campaign.id}/entities`;
  cultures = `${campaigns}/${campaign.id}/name-cultures`;
});

afterEach(async () => {
  await app.close();
  db.close();
});

async function createEntity(payload: object): Promise<Entity> {
  const result = await app.inject({
    method: "POST", url: entities, payload: { type: "document", name: "Almanac", data: {}, ...payload },
  });
  expect(result.statusCode, result.body).toBe(201);
  return result.json<Entity>();
}

describe("world API", () => {
  it("creates campaigns with a client UUID, updates them, and retains tombstones", async () => {
    const id = randomUUID();
    const url = `${campaigns}/${id}`;
    const create = await app.inject({ method: "POST", url: campaigns, payload: { id, name: "Amber Reach" } });
    expect(create.statusCode).toBe(201);
    expect((await app.inject(url)).json()).toMatchObject({ id, name: "Amber Reach", version: 0 });
    const update = await app.inject({ method: "PUT", url, payload: { version: 0, name: "Amber Isles" } });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({ id, name: "Amber Isles", version: 1 });
    expect((await app.inject({ method: "DELETE", url: url + "?version=1" })).json()).toMatchObject({ id, version: 2, deletedAt: expect.any(String) });
    expect((await app.inject(url)).statusCode).toBe(404);
    expect((await app.inject(campaigns)).json().items).toEqual([campaign]);
    expect((await app.inject(campaigns + "?includeDeleted=true")).json().items).toHaveLength(2);
  });

  it("filters and pages entities, checks versions, and excludes deleted entities", async () => {
    const region = await createEntity({ type: "location", data: { kind: "region" } });
    const first = await createEntity({ name: "Ámbar", parentId: region.id, tags: ["rumor"] });
    const second = await createEntity({ summary: "An Ámbar lantern", parentId: region.id });
    await createEntity({ name: "Ámbar" });
    const query = `${entities}?type=document&parentId=${region.id}&q=ámbar&limit=1`;
    const page = (await app.inject(query)).json<{ items: Entity[]; nextCursor: string }>();
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBe(page.items[0]?.id);
    const next = (await app.inject(query + "&cursor=" + page.nextCursor)).json();
    expect(next.nextCursor).toBeNull();
    expect([...page.items, ...next.items].map((item) => item.id)).toEqual([first.id, second.id].sort());

    const url = `${entities}/${first.id}`;
    expect((await app.inject(url)).json()).toEqual(first);
    const update = await app.inject({ method: "PUT", url, payload: { ...first, name: "New title" } });
    expect(update.json()).toMatchObject({ name: "New title", version: 1, tags: ["rumor"] });
    const stale = await app.inject({ method: "PUT", url, payload: first });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ error: { code: "version_conflict" } });
    const deletion = await app.inject({ method: "DELETE", url: url + "?version=1" });
    expect(deletion.json()).toMatchObject({ version: 2, deletedAt: expect.any(String) });
    expect((await app.inject(url)).statusCode).toBe(404);
    expect((await app.inject(entities)).json().items).toHaveLength(3);
    expect((await app.inject(entities + "?includeDeleted=true")).json().items).toHaveLength(4);
    expect((await app.inject(entities + "?limit=201")).json()).toMatchObject({
      error: { code: "validation_error", message: expect.stringContaining("limit") },
    });
    expect(db.prepare("SELECT version FROM change_log WHERE record_id = ? ORDER BY seq").pluck().all(first.id)).toEqual([0, 1, 2]);
  });

  it("lists light index rows with the parent's name, several types and longer pages", async () => {
    const region = await createEntity({ type: "location", name: "Region", data: { kind: "region" } });
    const npc = await createEntity({ type: "npc", name: "Ivo", body: "Long notes", summary: "keeper", parentId: region.id, data: {} });
    await createEntity({ name: "Ledger", parentId: region.id });
    const index = async (query: string) => (await app.inject(`${entities}?view=index&${query}`))
      .json<{ items: { id: string }[]; nextCursor: string | null }>();
    const all = await index("limit=1000");
    expect(all.nextCursor).toBeNull();
    expect(all.items).toHaveLength(3);
    expect(all.items.find(item => item.id === npc.id)).toEqual({
      id: npc.id, campaignId: campaign.id, type: "npc", name: "Ivo", parentId: region.id, imageAssetId: null, parentName: "Region",
    });
    const first = await index("limit=2");
    const rest = await index("limit=2&cursor=" + first.nextCursor);
    expect([...first.items, ...rest.items]).toEqual(all.items);
    expect((await index("types=npc,location&q=reg")).items.map(item => item.id)).toEqual([region.id]);
    expect((await index("types=npc,document&q=KEEPER")).items.map(item => item.id)).toEqual([npc.id]);

    for (const query of ["limit=1000", "view=index&limit=1001", "view=index&types=npc,dragon", "view=full"]) {
      expect((await app.inject(`${entities}?${query}`)).statusCode, query).toBe(400);
    }
    expect((await app.inject(entities + "/overview")).json<{ recent: object[] }>().recent).toContainEqual(all.items[0]);
  });

  it("rewrites entity and book mentions, groups backlink labels, and hides deleted sources", async () => {
    const target = await createEntity({});
    const body = `@[Archive](entity:${target.id}) @[Almanac](entity:${target.id}) @[Dagger](5e:item/dagger|phb)`;
    const source = await createEntity({ body });
    const url = `${entities}/${source.id}`;
    const backlinks = `${entities}/${target.id}/backlinks`;
    expect((await app.inject(backlinks)).json()).toEqual([{
      entity: { id: source.id, campaignId: campaign.id, type: "document", name: source.name, parentId: null, imageAssetId: null, parentName: null },
      labels: ["Archive", "Almanac"],
    }]);
    expect(db.prepare("SELECT target FROM mentions WHERE target_kind = 'book'").pluck().get()).toBe("item/dagger|phb");
    const update = await app.inject({ method: "PUT", url, payload: { ...source, body: "" } });
    expect(update.statusCode).toBe(200);
    expect((await app.inject(backlinks)).json()).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) FROM mentions").pluck().get()).toBe(0);
    await createEntity({ body }).then((entity) => app.inject({ method: "DELETE", url: `${entities}/${entity.id}?version=${entity.version}` }));
    expect((await app.inject(backlinks)).json()).toEqual([]);
  });

  it("rejects hierarchy cycles and resolves zones from outer region to inner location", async () => {
    const region = await createEntity({ type: "location", data: { kind: "region", zone: { biome: "coastal" } } });
    const village = await createEntity({
      type: "location", parentId: region.id, data: { kind: "settlement", zone: { wealth: "poor" } },
    });
    const document = await createEntity({ parentId: village.id });
    expect((await app.inject(`${entities}/${region.id}/children`)).json()).toEqual([village]);
    expect((await app.inject(`${entities}/${document.id}/ancestors`)).json()).toEqual([village, region]);
    expect((await app.inject(`${entities}/${document.id}/zone`)).json()).toMatchObject({ biome: "coastal", wealth: "poor" });
    const cycle = await app.inject({
      method: "PUT", url: `${entities}/${region.id}`, payload: { ...region, parentId: village.id },
    });
    expect(cycle.statusCode).toBe(400);
    expect(cycle.json().error.message).toMatch(/cycle/);
    const other = (await app.inject({ method: "POST", url: campaigns, payload: { name: "Other shore" } })).json<Campaign>();
    const foreign = await app.inject({
      method: "POST", url: `${campaigns}/${other.id}/entities`,
      payload: { type: "document", name: "Lost note", data: {}, parentId: region.id },
    });
    expect(foreign.statusCode).toBe(400);
  });

  it("lists nested entries and field references independently of note backlinks", async () => {
    const district = await createEntity({ type: "location", data: { kind: "region" } });
    const inn = await createEntity({ type: "location", parentId: district.id, data: { kind: "building" } });
    const faction = await createEntity({ type: "faction", data: {} });
    const npc = await createEntity({ type: "npc", parentId: inn.id, data: { factionId: faction.id, homeLocationId: district.id } });
    const shop = await createEntity({ type: "shop", parentId: inn.id, data: { businessType: "Inn", ownerId: npc.id } });
    const item = await createEntity({ type: "item", data: { holderId: npc.id } });
    const removed = await createEntity({ parentId: inn.id });
    await app.inject({ method: "DELETE", url: `${entities}/${removed.id}?version=${removed.version}` });

    const all = (await app.inject(entities + "/" + district.id + "/children?depth=all")).json<Entity[]>();
    expect(all.map(entry => entry.id).sort()).toEqual([inn.id, npc.id, shop.id].sort());
    expect((await app.inject(entities + "/" + faction.id + "/relations")).json().members).toEqual([npc]);
    expect((await app.inject(entities + "/" + district.id + "/relations")).json().residents).toEqual([npc]);
    expect((await app.inject(entities + "/" + npc.id + "/relations")).json()).toMatchObject({ owners: [shop], carried: [item] });
    expect((await app.inject(entities + "/" + npc.id + "/backlinks")).json()).toEqual([]);
  });

  it("re-homes NPCs and re-holds items only onto valid holders", async () => {
    const town = await createEntity({ type: "location", data: { kind: "settlement" } });
    const inn = await createEntity({ type: "location", parentId: town.id, data: { kind: "building" } });
    const npc = await createEntity({ type: "npc", parentId: inn.id, data: { homeLocationId: inn.id } });
    const item = await createEntity({ type: "item", data: { holderId: inn.id } });
    const faction = await createEntity({ type: "faction", data: {} });
    const put = (entity: Entity, payload: object) =>
      app.inject({ method: "PUT", url: `${entities}/${entity.id}`, payload: { ...entity, ...payload } });

    const moved = await put(npc, { parentId: town.id, data: { ...npc.data, homeLocationId: town.id } });
    expect(moved.json()).toMatchObject({ parentId: town.id, data: { homeLocationId: town.id }, version: 1 });
    const held = await put(item, { data: { ...item.data, holderId: npc.id } });
    expect(held.json()).toMatchObject({ data: { holderId: npc.id } });

    const wrongHome = await put(moved.json<Entity>(), { data: { ...npc.data, homeLocationId: faction.id } });
    expect(wrongHome.statusCode).toBe(400);
    expect(wrongHome.json().error.message).toMatch(/homeLocationId/);
    const wrongHolder = await put(held.json<Entity>(), { data: { ...item.data, holderId: faction.id } });
    expect(wrongHolder.statusCode).toBe(400);
    const selfHolder = await put(held.json<Entity>(), { data: { ...item.data, holderId: item.id } });
    expect(selfHolder.statusCode).toBe(400);
    const removed = await createEntity({ type: "location", data: { kind: "room" } });
    await app.inject({ method: "DELETE", url: `${entities}/${removed.id}?version=${removed.version}` });
    expect((await put(held.json<Entity>(), { data: { ...item.data, holderId: removed.id } })).statusCode).toBe(400);
    // Clearing a reference is always allowed.
    expect((await put(held.json<Entity>(), { data: { ...item.data, holderId: null } })).json())
      .toMatchObject({ data: { holderId: null } });
  });

  it("records only the chosen available name and rejects a repeated claim", async () => {
    const culture = (await app.inject({
      method: "POST", url: cultures, payload: { name: "Hillfolk", lists: { scouts: ["Ari", "Rin", "Fen"] } },
    })).json<NameCulture>();
    const url = cultures + "/" + culture.id;
    const claim = () => app.inject({ method: "POST", url: url + "/draw", payload: { list: "scouts", name: "Rin" } });
    expect((await claim()).json()).toMatchObject({ name: "Rin", culture: { used: ["Rin"] } });
    expect((await claim()).statusCode).toBe(409);
    expect((await app.inject(url)).json()).toMatchObject({ used: ["Rin"], version: 1 });
  });

  it("updates cultures and logs draws, releases, and deletion", async () => {
    const created = await app.inject({
      method: "POST", url: cultures, payload: { name: "Islander", lists: { sailors: ["Ellin"] } },
    });
    expect(created.statusCode).toBe(201);
    const culture = created.json<NameCulture>();
    const url = `${cultures}/${culture.id}`;
    expect((await app.inject(url)).json()).toEqual(culture);
    expect((await app.inject(cultures)).json()).toEqual({ items: [culture], nextCursor: null });
    expect((await app.inject({ method: "PUT", url, payload: { ...culture, name: "Coastal" } })).json())
      .toMatchObject({ name: "Coastal", version: 1 });
    const draw = () => app.inject({ method: "POST", url: url + "/draw", payload: { list: "sailors" } });
    expect((await draw()).json()).toMatchObject({ name: "Ellin", culture: { used: ["Ellin"], version: 2 } });
    const exhausted = await draw();
    expect(exhausted.statusCode).toBe(409);
    expect(exhausted.json().error.code).toBe("exhausted");
    const released = await app.inject({ method: "POST", url: url + "/release", payload: { name: "Ellin" } });
    expect(released.json()).toMatchObject({ used: [], version: 3 });
    expect((await draw()).statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: url + "?version=4" })).json()).toMatchObject({ version: 5, deletedAt: expect.any(String) });
    expect((await app.inject(cultures)).json()).toEqual({ items: [], nextCursor: null });
    expect(db.prepare("SELECT version FROM change_log WHERE table_name = 'name_cultures' ORDER BY seq").pluck().all())
      .toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("rolls back entity and change-log writes if mention indexing fails", async () => {
    db.exec("CREATE TRIGGER reject_mention BEFORE INSERT ON mentions BEGIN SELECT RAISE(ABORT, 'test failure'); END");
    const id = randomUUID();
    const result = await app.inject({
      method: "POST", url: entities,
      payload: { id, type: "document", name: "Lost note", data: {}, body: "@[Dagger](5e:item/dagger|phb)" },
    });
    expect(result.statusCode).toBe(500);
    expect(db.prepare("SELECT id FROM entities WHERE id = ?").get(id)).toBeUndefined();
    expect(db.prepare("SELECT seq FROM change_log WHERE record_id = ?").get(id)).toBeUndefined();
  });
});

it("records and undoes finite and unlimited stock sales without changing listed prices", async () => {
  const shop = await createEntity({ type: "shop", name: "Bridge supplies", data: {
    businessType: "General store", inventory: [
      { name: "Rope", ref: null, priceCp: 200, quantity: 3 },
      { name: "Torch", ref: null, priceCp: 10, quantity: null },
    ],
  } });
  const sessionId = randomUUID();
  const sessions = `${campaigns}/${campaign.id}/sessions`;
  expect((await app.inject({ method: "POST", url: sessions, payload: { id: sessionId, name: "Market day" } })).statusCode).toBe(201);
  const path = entities + "/" + shop.id + "/sales";
  const send = (payload: object, url = path) => app.inject({ method: "POST", url, payload });
  const sale = { version: 0, index: 0, quantity: 2, unitPriceCp: 150, buyer: "Iria", sessionId, language: "es" };
  expect((await send({ ...sale, quantity: 4 })).statusCode).toBe(400);
  const sold = await send(sale);
  expect(sold.statusCode, sold.body).toBe(200);
  expect(sold.json()).toMatchObject({ version: 1, data: { inventory: [
    { priceCp: 200, quantity: 1 }, { quantity: null },
  ] } });
  expect((await send(sale)).statusCode).toBe(409);
  expect((await app.inject(sessions + "/" + sessionId)).json()).toMatchObject({
    log: [{ text: "Iria compra 2 × Rope a 1 po 5 pp" }],
    loot: [{ item: "Rope", quantity: 2, valueCp: 300, source: "shop", sourceId: shop.id, sourceLabel: "Bridge supplies", recipient: "Iria" }],
  });
  const undo = (version: number) => send({ version }, path + "/undo");
  expect((await undo(1)).json()).toMatchObject({ version: 2, data: { inventory: [{ quantity: 3 }, { quantity: null }] } });
  expect((await undo(1)).statusCode).toBe(409);
  expect((await app.inject(sessions + "/" + sessionId)).json()).toMatchObject({ log: [], loot: [] });
  expect((await send({ ...sale, sessionId: undefined, version: 2, index: 1, quantity: 99 })).json())
    .toMatchObject({ version: 3, data: { inventory: [{ quantity: 3 }, { quantity: null }] } });
  expect((await undo(3)).json()).toMatchObject({ version: 4, data: { inventory: [{ quantity: 3 }, { quantity: null }] } });
});

it("stores NPC and monster spell links and fills them in for older records", async () => {
  const npc = await app.inject({ method: "POST", url: entities, payload: {
    type: "npc", name: "Court mage", data: { statsRef: "creature/goblin|mm", spells: ["spell/fire-bolt|phb"] },
  } });
  expect(npc.statusCode, npc.body).toBe(201);
  expect(npc.json()).toMatchObject({ data: { statsRef: "creature/goblin|mm", spells: ["spell/fire-bolt|phb"] } });
  const url = `${entities}/${npc.json<Entity>().id}`;
  expect((await app.inject(url)).json()).toMatchObject({ data: { spells: ["spell/fire-bolt|phb"] } });
  const monster = await app.inject({ method: "POST", url: entities, payload: { type: "monster", name: "Hag", data: { spells: ["spell/fire-bolt|phb"] } } });
  expect(monster.json()).toMatchObject({ data: { spells: ["spell/fire-bolt|phb"] } });
  const plain = await app.inject({ method: "POST", url: entities, payload: { type: "npc", name: "Farmer", data: {} } });
  expect(plain.json()).toMatchObject({ data: { spells: [] } });
});

describe("world validation and cascade soft-delete", () => {
  it("requires ?version= on DELETE for campaigns, entities, and name cultures", async () => {
    const doc = await createEntity({ name: "Draft" });
    const culture = (await app.inject({
      method: "POST", url: cultures, payload: { name: "Borderfolk", lists: { given: ["Taran"] } },
    })).json<NameCulture>();

    for (const url of [`${campaigns}/${campaign.id}`, `${entities}/${doc.id}`, `${cultures}/${culture.id}`]) {
      const missing = await app.inject({ method: "DELETE", url });
      expect(missing.statusCode, missing.body).toBe(400);
      expect(missing.json()).toMatchObject({ error: { code: "validation_error" } });
    }
  });

  it("rejects changing entity.type on PUT", async () => {
    const town = await createEntity({ type: "location", name: "Port", data: { kind: "settlement" } });
    const changed = await app.inject({
      method: "PUT",
      url: `${entities}/${town.id}`,
      payload: { ...town, type: "npc", data: {} },
    });
    expect(changed.statusCode, changed.body).toBe(400);
    expect(changed.json()).toMatchObject({ error: { code: "validation_error" } });
    expect((await app.inject(`${entities}/${town.id}`)).json()).toMatchObject({ type: "location", version: 0 });
  });

  it("blocks deleting entities still referenced by homeLocationId, holderId, or maps.location_entity_id", async () => {
    const town = await createEntity({ type: "location", name: "Harbor", data: { kind: "settlement" } });
    const resident = await createEntity({ type: "npc", name: "Mira", data: { homeLocationId: town.id } });
    const relic = await createEntity({ type: "item", name: "Compass", data: { holderId: resident.id } });

    const delTownWithResident = await app.inject({ method: "DELETE", url: `${entities}/${town.id}?version=0` });
    expect(delTownWithResident.statusCode, delTownWithResident.body).toBe(409);
    expect(delTownWithResident.json()).toMatchObject({ error: { code: "entity_has_references" } });

    const delNpcWithItem = await app.inject({ method: "DELETE", url: `${entities}/${resident.id}?version=0` });
    expect(delNpcWithItem.statusCode, delNpcWithItem.body).toBe(409);
    expect(delNpcWithItem.json()).toMatchObject({ error: { code: "entity_has_references" } });

    // Clear item holder -> NPC can now be deleted.
    const clearedItem = await app.inject({
      method: "PUT", url: `${entities}/${relic.id}`, payload: { ...relic, data: { ...relic.data, holderId: null } },
    });
    expect(clearedItem.statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: `${entities}/${resident.id}?version=0` })).statusCode).toBe(200);

    // Link a map to town -> deleting town is still blocked until map is deleted.
    const mapId = randomUUID();
    const mapRes = await app.inject({
      method: "POST",
      url: `${campaigns}/${campaign.id}/maps`,
      payload: { ...newSyncFields(), id: mapId, campaignId: campaign.id, name: "Harbor map", locationEntityId: town.id },
    });
    expect(mapRes.statusCode, mapRes.body).toBe(201);
    const delTownWithMap = await app.inject({ method: "DELETE", url: `${entities}/${town.id}?version=0` });
    expect(delTownWithMap.statusCode, delTownWithMap.body).toBe(409);
    expect(delTownWithMap.json()).toMatchObject({ error: { code: "entity_has_references" } });

    expect((await app.inject({
      method: "DELETE", url: `${campaigns}/${campaign.id}/maps/${mapId}`, payload: { version: 0 },
    })).statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: `${entities}/${town.id}?version=0` })).statusCode).toBe(200);
  });

  it("cascade soft-deletes all campaign child tables, logs changes, cleans mentions, and deletes campaign assets on disk", async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), "dmsp-cascade-"));
    const localDb = openDb(":memory:");
    const localApp = buildApp({ db: localDb, config: { port: 0, host: "127.0.0.1", appDataDir, fivetoolsDataDir: null } });
    try {
      const target = (await localApp.inject({ method: "POST", url: campaigns, payload: { name: "Doomed" } })).json<Campaign>();
      const keeper = (await localApp.inject({ method: "POST", url: campaigns, payload: { name: "Safe" } })).json<Campaign>();
      const scope = `${campaigns}/${target.id}`;
      const keeperScope = `${campaigns}/${keeper.id}`;

      // Global random table (must NOT be deleted when a campaign is deleted).
      const globalTable = (await localApp.inject({
        method: "POST", url: `${API_BASE}/tables`, payload: { name: "Global table", entries: [{ weight: 1, text: "A" }] },
      })).json<{ id: string }>();

      // Seed active records in all 12 campaign-scoped tables + mentions + disk assets.
      const asset = await uploadPng(localApp, target.id);
      const keeperAsset = await uploadPng(localApp, keeper.id);
      const assetDir = join(appDataDir, "assets", target.id);
      const keeperAssetFile = join(appDataDir, "assets", keeper.id, keeperAsset.id);
      expect(existsSync(join(assetDir, asset.id))).toBe(true);
      expect(existsSync(keeperAssetFile)).toBe(true);

      const loc = (await localApp.inject({
        method: "POST", url: `${scope}/entities`, payload: { type: "location", name: "Citadel", data: { kind: "settlement" } },
      })).json<Entity>();
      const npc = (await localApp.inject({
        method: "POST", url: `${scope}/entities`,
        payload: { type: "npc", name: "Warden", imageAssetId: asset.id, body: `@[Citadel](entity:${loc.id})`, data: { homeLocationId: loc.id } },
      })).json<Entity>();
      const culture = (await localApp.inject({
        method: "POST", url: `${scope}/name-cultures`, payload: { name: "Citadel folk", lists: { names: ["A"] } },
      })).json<{ id: string }>();
      const table = (await localApp.inject({
        method: "POST", url: `${scope}/tables`, payload: { name: "Rumors", entries: [{ weight: 1, text: "Fog" }] },
      })).json<{ id: string }>();
      const map = (await localApp.inject({
        method: "POST", url: `${scope}/maps`,
        payload: { ...newSyncFields(), campaignId: target.id, name: "Realm", locationEntityId: loc.id },
      })).json<{ id: string }>();
      const mapVersion = (await localApp.inject({
        method: "POST", url: `${scope}/maps/${map.id}/versions`,
        payload: { ...newSyncFields(), campaignId: target.id, mapId: map.id, name: "v1", assetId: asset.id, width: 2, height: 1 },
      })).json<{ id: string }>();
      const marker = (await localApp.inject({
        method: "POST", url: `${scope}/maps/${map.id}/markers`,
        payload: { ...newSyncFields(), campaignId: target.id, mapId: map.id, kind: "entity", entityId: loc.id, x: 0.5, y: 0.5 },
      })).json<{ id: string }>();
      const combat = (await localApp.inject({
        method: "POST", url: `${scope}/combats`, payload: { id: randomUUID(), name: "Ambush", combatants: [] },
      })).json<{ id: string }>();
      const session = (await localApp.inject({
        method: "POST", url: `${scope}/sessions`, payload: { id: randomUUID(), name: "Session 1" },
      })).json<{ id: string }>();
      expect((await localApp.inject({
        method: "POST", url: `${scope}/world/calendar`,
        payload: { action: "configure", months: [{ name: "M1", days: 30 }], date: { year: 1, month: 1, day: 1 }, version: 0 },
      })).statusCode).toBe(200);
      const threat = (await localApp.inject({
        method: "POST", url: `${scope}/entities`, payload: { type: "threat", name: "Siege", data: {} },
      })).json<Entity>();
      const clockRes = await localApp.inject({
        method: "POST", url: `${scope}/world/entities/${threat.id}/clocks`,
        payload: { id: randomUUID(), name: "Siege", segments: 4 },
      });
      expect(clockRes.statusCode, clockRes.body).toBe(201);
      const clock = clockRes.json<{ id: string; version: number }>();
      const clockStep = await localApp.inject({
        method: "POST", url: `${scope}/world/entities/${threat.id}/clocks/${clock.id}/actions`,
        payload: { action: "set", filled: 1, version: clock.version },
      });
      expect(clockStep.statusCode, clockStep.body).toBe(200);

      // Verify mentions exist before deletion.
      expect(localDb.prepare("SELECT COUNT(*) FROM mentions WHERE source_id = ?").pluck().get(npc.id)).toBe(1);

      // Delete the campaign (version is 1 because calendar configure updated campaign.current_date).
      const currentCampaign = (await localApp.inject(`${campaigns}/${target.id}`)).json<Campaign>();
      const deleted = await localApp.inject({ method: "DELETE", url: `${scope}?version=${currentCampaign.version}` });
      expect(deleted.statusCode, deleted.body).toBe(200);
      expect(deleted.json()).toMatchObject({ id: target.id, deletedAt: expect.any(String) });

      // Every campaign-scoped table must have zero active rows for target.id and every child row must be soft-deleted + logged.
      const childTables = [
        "entities", "name_cultures", "assets", "maps", "map_versions", "map_markers",
        "random_tables", "combats", "sessions", "world_calendars", "world_clocks", "world_events",
      ] as const;
      for (const tbl of childTables) {
        expect(
          localDb.prepare(`SELECT COUNT(*) FROM ${tbl} WHERE campaign_id = ? AND deleted_at IS NULL`).pluck().get(target.id),
          `${tbl} still has active rows`,
        ).toBe(0);
        const softDeleted = localDb.prepare(`SELECT id, version FROM ${tbl} WHERE campaign_id = ? AND deleted_at IS NOT NULL`)
          .all(target.id) as { id: string; version: number }[];
        expect(softDeleted.length, `${tbl} should have soft-deleted rows`).toBeGreaterThan(0);
        for (const row of softDeleted) {
          const logged = localDb.prepare("SELECT version FROM change_log WHERE table_name = ? AND record_id = ? ORDER BY seq DESC LIMIT 1")
            .pluck().get(tbl, row.id);
          expect(logged, `missing change_log entry for ${tbl}/${row.id}`).toBe(row.version);
        }
      }

      // Mentions for target campaign's entities are cleared.
      expect(localDb.prepare("SELECT COUNT(*) FROM mentions WHERE source_id = ?").pluck().get(npc.id)).toBe(0);

      // Sync endpoint returns tombstones (no active children).
      const syncSnap = (await localApp.inject(`${API_BASE}/sync/changes?campaignId=${target.id}`)).json<{ items: Array<{ table: string; record: { deletedAt: string | null } }> }>();
      expect(syncSnap.items.length).toBeGreaterThan(12);
      expect(syncSnap.items.every(item => item.record.deletedAt !== null)).toBe(true);

      // Disk directory for deleted campaign is removed; keeper campaign assets and global table remain intact.
      expect(existsSync(assetDir)).toBe(false);
      expect(existsSync(keeperAssetFile)).toBe(true);
      expect((await localApp.inject(`${API_BASE}/tables/${globalTable.id}`)).statusCode).toBe(200);
      expect((await localApp.inject(`${keeperScope}/assets/${keeperAsset.id}`)).statusCode).toBe(200);
      expect([culture.id, table.id, mapVersion.id, marker.id, combat.id, session.id].every(Boolean)).toBe(true);
    } finally {
      await localApp.close();
      localDb.close();
      await rm(appDataDir, { recursive: true, force: true });
    }
  });

  it("cleans up unreferenced entity portrait assets on replace/clear/delete while preserving shared assets", async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), "dmsp-portrait-"));
    const localDb = openDb(":memory:");
    const localApp = buildApp({ db: localDb, config: { port: 0, host: "127.0.0.1", appDataDir, fivetoolsDataDir: null } });
    try {
      const c = (await localApp.inject({ method: "POST", url: campaigns, payload: { name: "Portraits" } })).json<Campaign>();
      const scope = `${campaigns}/${c.id}`;
      const sharedAsset = await uploadPng(localApp, c.id);
      const uniqueAsset = await uploadPng(localApp, c.id);

      const first = (await localApp.inject({
        method: "POST", url: `${scope}/entities`, payload: { type: "npc", name: "Twin A", imageAssetId: sharedAsset.id, data: {} },
      })).json<Entity>();
      const second = (await localApp.inject({
        method: "POST", url: `${scope}/entities`, payload: { type: "npc", name: "Twin B", imageAssetId: sharedAsset.id, data: {} },
      })).json<Entity>();

      // Replacing Twin A's portrait with uniqueAsset must NOT delete sharedAsset (Twin B still uses it).
      const swapped = await localApp.inject({
        method: "PUT", url: `${scope}/entities/${first.id}`, payload: { ...first, imageAssetId: uniqueAsset.id },
      });
      expect(swapped.statusCode).toBe(200);
      expect(existsSync(join(appDataDir, "assets", c.id, sharedAsset.id))).toBe(true);
      expect((await localApp.inject(`${scope}/assets/${sharedAsset.id}`)).statusCode).toBe(200);

      // Clearing Twin A's portrait deletes uniqueAsset (no longer referenced anywhere).
      const cleared = await localApp.inject({
        method: "PUT", url: `${scope}/entities/${first.id}`, payload: { ...swapped.json<Entity>(), imageAssetId: null },
      });
      expect(cleared.statusCode).toBe(200);
      expect(existsSync(join(appDataDir, "assets", c.id, uniqueAsset.id))).toBe(false);
      expect((await localApp.inject(`${scope}/assets/${uniqueAsset.id}`)).statusCode).toBe(404);

      // Deleting Twin B deletes sharedAsset because no active entity references it anymore.
      expect((await localApp.inject({ method: "DELETE", url: `${scope}/entities/${second.id}?version=0` })).statusCode).toBe(200);
      expect(existsSync(join(appDataDir, "assets", c.id, sharedAsset.id))).toBe(false);
      expect((await localApp.inject(`${scope}/assets/${sharedAsset.id}`)).statusCode).toBe(404);
    } finally {
      await localApp.close();
      localDb.close();
      await rm(appDataDir, { recursive: true, force: true });
    }
  });
});
