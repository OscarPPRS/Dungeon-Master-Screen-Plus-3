import { API_BASE, newSyncFields, type CampaignMap, type MapVersion } from "@dmsp/shared";
import { expect, it } from "vitest";
import { buildApp } from "../../core/app.js";
import { openDb, type Db } from "../../db/db.js";

type Ordered = { id: string; name: string; sort: number };

// What CampaignHome did before: every page by ID, then a stable sort by `sort` and name.
const clientOrder = <T extends Ordered>(rows: T[]) =>
  [...rows].sort((a, b) => a.id.localeCompare(b.id)).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));

function seed(db: Db) {
  const { createdAt, updatedAt } = newSyncFields();
  const campaign = (name: string) => {
    const id = crypto.randomUUID();
    db.prepare("INSERT INTO campaigns (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)").run(id, name, createdAt, updatedAt);
    return id;
  };
  const map = (campaignId: string, name: string, sort: number, id: string = crypto.randomUUID(), deleted = false) => {
    db.prepare(`INSERT INTO maps (id, campaign_id, created_at, updated_at, deleted_at, name, sort)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, campaignId, createdAt, updatedAt, deleted ? updatedAt : null, name, sort);
    return id;
  };
  const asset = (campaignId: string) => {
    const id = crypto.randomUUID();
    db.prepare(`INSERT INTO assets (id, campaign_id, created_at, updated_at, file_name, mime_type, byte_size, width, height)
      VALUES (?, ?, ?, ?, 'map.png', 'image/png', 1, 2, 1)`).run(id, campaignId, createdAt, updatedAt);
    return id;
  };
  const version = (campaignId: string, mapId: string, name: string, sort: number, id: string = crypto.randomUUID(), deleted = false) => {
    db.prepare(`INSERT INTO map_versions (id, campaign_id, created_at, updated_at, deleted_at, map_id, name, asset_id, width, height, sort)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 2, 1, ?)`)
      .run(id, campaignId, createdAt, updatedAt, deleted ? updatedAt : null, mapId, name, asset(campaignId), sort);
    return id;
  };
  return { campaign, map, version };
}

it("returns the campaign cover in one bounded request with the client order", async () => {
  const db = openDb(":memory:");
  const app = buildApp({ db, config: { port: 0, host: "127.0.0.1", fivetoolsDataDir: null, appDataDir: "unused" } });
  try {
    const { campaign, map, version } = seed(db);
    const cover = (campaignId: string) => app.inject(API_BASE + "/campaigns/" + campaignId + "/maps/cover");

    const empty = campaign("Empty");
    const emptyCover = await cover(empty);
    expect(emptyCover.statusCode, emptyCover.payload).toBe(200);
    expect(emptyCover.json()).toEqual({ map: null, version: null });
    expect((await cover(crypto.randomUUID())).statusCode).toBe(404);
    expect((await cover("not-a-uuid")).statusCode).toBe(400);

    // 150 maps read in pages of 100, so the winner sits past the first cursor.
    const campaignId = campaign("Large");
    const other = campaign("Other");
    const uuid = (prefix: string, index: number) => prefix + "0000000-0000-4000-8000-" + String(index).padStart(12, "0");
    for (let index = 0; index < 150; index += 1) map(campaignId, "Region " + index, 1 + (index % 3), uuid("1", index));
    // Lower sort in another campaign and a deleted lower sort in this one never win.
    map(other, "Elsewhere", -10);
    map(campaignId, "Deleted", -5, undefined, true);
    const ties = ["Zone", "Égide", "egide", "Égide"].map((name, index) => map(campaignId, name, 0, uuid("e", 3 - index)));
    // The complete tie with the highest ID still loses to the same name and sort with a lower ID.
    map(campaignId, "Égide", 0, "ffffffff-ffff-4fff-bfff-ffffffffffff");
    const rows = db.prepare("SELECT id, name, sort FROM maps WHERE campaign_id = ? AND deleted_at IS NULL")
      .all(campaignId) as Ordered[];
    const expected = clientOrder(rows)[0]!;
    expect(ties).toContain(expected.id);
    const firstPage = await app.inject(API_BASE + "/campaigns/" + campaignId + "/maps?limit=100");
    expect(firstPage.statusCode).toBe(200);
    expect(firstPage.json<{ items: Ordered[] }>().items.map(row => row.id)).not.toContain(expected.id);

    const noVersion = await cover(campaignId);
    expect(noVersion.statusCode).toBe(200);
    expect(noVersion.json()).toMatchObject({ map: { id: expected.id, name: expected.name }, version: null });

    // Versions out of order, with ties, a deleted lower sort and a lower sort on another map.
    version(campaignId, expected.id, "Old", -3, undefined, true);
    version(campaignId, rows.find(row => row.id !== expected.id)!.id, "Elsewhere", -9);
    for (const [name, sort] of [["Night", 2], ["dawn", 1], ["Dawn", 1], ["Day", 1], ["dawn", 1]] as const) {
      version(campaignId, expected.id, name, sort);
    }
    const versionRows = db.prepare(`SELECT id, name, sort FROM map_versions
      WHERE campaign_id = ? AND map_id = ? AND deleted_at IS NULL`).all(campaignId, expected.id) as Ordered[];
    const result = (await cover(campaignId)).json<{ map: CampaignMap; version: MapVersion }>();
    expect(result.map).toMatchObject({ id: expected.id, campaignId, sort: 0 });
    expect(result.version).toMatchObject({ id: clientOrder(versionRows)[0]!.id, mapId: expected.id, width: 2, height: 1 });
    expect(result.version.assetId).toEqual(expect.any(String));
  } finally {
    await app.close();
    db.close();
  }
});

it("scopes map cascades by campaign so SQLite uses the campaign indexes", () => {
  const db = openDb(":memory:");
  try {
    const plan = (sql: string) => (db.prepare("EXPLAIN QUERY PLAN " + sql).all("c", "m") as Array<{ detail: string }>)
      .map(row => row.detail).join("; ");
    expect(plan("SELECT id, version FROM map_versions WHERE campaign_id = ? AND map_id = ? AND deleted_at IS NULL"))
      .toMatch(/USING INDEX map_versions_map/);
    expect(plan("SELECT id, version FROM map_markers WHERE campaign_id = ? AND map_id = ? AND deleted_at IS NULL"))
      .toMatch(/USING INDEX map_markers_map/);
    expect(plan("SELECT id, version FROM map_markers WHERE campaign_id = ? AND child_map_id = ? AND deleted_at IS NULL"))
      .toMatch(/USING INDEX map_markers_child/);
    // Before: the child link lookup had no leading campaign_id and scanned the table.
    expect(plan("SELECT id, version FROM map_markers WHERE child_map_id = ? AND deleted_at IS NULL AND ? IS NOT NULL"))
      .toMatch(/SCAN map_markers/);
  } finally {
    db.close();
  }
});

it("lists compact summaries for the entities linked by the pins of one version", async () => {
  const db = openDb(":memory:");
  const app = buildApp({ db, config: { port: 0, host: "127.0.0.1", fivetoolsDataDir: null, appDataDir: "unused" } });
  try {
    const { campaign, map, version } = seed(db);
    const campaignId = campaign("Linked");
    const other = campaign("Other");
    const { createdAt, updatedAt } = newSyncFields();
    const entity = (campaign: string, name: string, type: string, deleted = false) => {
      const id = crypto.randomUUID();
      db.prepare(`INSERT INTO entities (id, campaign_id, created_at, updated_at, deleted_at, type, name, body)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, campaign, createdAt, updatedAt, deleted ? updatedAt : null, type, name, "x".repeat(5000));
      return id;
    };
    const mapId = map(campaignId, "Island", 0);
    const otherMap = map(campaignId, "Cave", 1);
    const day = version(campaignId, mapId, "Day", 0);
    const night = version(campaignId, mapId, "Night", 1);
    const marker = (entityId: string | null, options: { versionId?: string; hidden?: boolean; deleted?: boolean; onMap?: string } = {}) =>
      db.prepare(`INSERT INTO map_markers (id, campaign_id, created_at, updated_at, deleted_at, map_id, map_version_id, kind, entity_id, x, y, hidden)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'entity', ?, 0.5, 0.5, ?)`).run(crypto.randomUUID(), campaignId, createdAt, updatedAt,
        options.deleted ? updatedAt : null, options.onMap ?? mapId, options.versionId ?? null, entityId, Number(options.hidden ?? false));
    const shared = entity(campaignId, "Harbour", "location");
    const dayOnly = entity(campaignId, "Market", "shop");
    const nightOnly = entity(campaignId, "Smuggler", "npc");
    const secret = entity(campaignId, "Cult", "faction");
    const gone = entity(campaignId, "Ruin", "location", true);
    const elsewhere = entity(campaignId, "Mine", "location");
    const removedPin = entity(campaignId, "Old camp", "location");
    marker(shared);
    marker(shared, { versionId: day });
    marker(dayOnly, { versionId: day });
    marker(nightOnly, { versionId: night });
    marker(secret, { hidden: true });
    marker(gone);
    marker(elsewhere, { onMap: otherMap });
    marker(removedPin, { deleted: true });
    marker(null);
    marker(entity(other, "Foreign", "npc"));

    const url = API_BASE + "/campaigns/" + campaignId + "/maps/" + mapId + "/linked-entities";
    const list = async (query: string) => {
      const response = await app.inject(url + query);
      expect(response.statusCode, response.payload).toBe(200);
      return response.json<{ items: Array<{ id: string; name: string; type: string }>; nextCursor: string | null }>();
    };
    const names = async (query: string) => (await list(query)).items.map(item => item.name).sort();
    expect(await names("?versionId=" + day)).toEqual(["Cult", "Harbour", "Market"]);
    expect(await names("?versionId=" + day + "&hidden=false")).toEqual(["Harbour", "Market"]);
    expect(await names("?versionId=" + night + "&hidden=false")).toEqual(["Harbour", "Smuggler"]);
    expect(await names("")).toEqual(["Cult", "Harbour"]);
    const first = await list("?versionId=" + day + "&limit=2");
    expect(first.items).toHaveLength(2);
    expect(Object.keys(first.items[0]!).sort()).toEqual(["id", "name", "type"]);
    const rest = await list("?versionId=" + day + "&limit=2&cursor=" + first.nextCursor);
    expect(rest).toMatchObject({ nextCursor: null });
    expect([...first.items, ...rest.items].map(item => item.id)).toEqual([secret, shared, dayOnly].sort());
    expect((await app.inject(url + "?limit=501")).statusCode).toBe(400);
    expect((await app.inject(API_BASE + "/campaigns/" + other + "/maps/" + mapId + "/linked-entities")).statusCode).toBe(404);
  } finally {
    await app.close();
    db.close();
  }
});
