import { randomUUID } from "node:crypto";
import { API_BASE, type Campaign, type Entity, type NameCulture } from "@dmsp/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../core/app.js";
import { openDb } from "../../db/db.js";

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
    expect((await app.inject({ method: "DELETE", url })).json()).toMatchObject({ id, version: 2, deletedAt: expect.any(String) });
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

  it("rewrites entity and book mentions, groups backlink labels, and hides deleted sources", async () => {
    const target = await createEntity({});
    const body = `@[Archive](entity:${target.id}) @[Almanac](entity:${target.id}) @[Dagger](5e:item/dagger|phb)`;
    const source = await createEntity({ body });
    const url = `${entities}/${source.id}`;
    const backlinks = `${entities}/${target.id}/backlinks`;
    expect((await app.inject(backlinks)).json()).toEqual([{ entity: source, labels: ["Archive", "Almanac"] }]);
    expect(db.prepare("SELECT target FROM mentions WHERE target_kind = 'book'").pluck().get()).toBe("item/dagger|phb");
    const update = await app.inject({ method: "PUT", url, payload: { ...source, body: "" } });
    expect(update.statusCode).toBe(200);
    expect((await app.inject(backlinks)).json()).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) FROM mentions").pluck().get()).toBe(0);
    await createEntity({ body }).then((entity) => app.inject({ method: "DELETE", url: `${entities}/${entity.id}` }));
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
    await app.inject({ method: "DELETE", url: entities + "/" + removed.id });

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
    await app.inject({ method: "DELETE", url: entities + "/" + removed.id });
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
    expect((await app.inject({ method: "DELETE", url })).json()).toMatchObject({ version: 5, deletedAt: expect.any(String) });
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
    log: [{ text: "Iria compra 2 Ã— Rope a 1 po 5 pp" }],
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
