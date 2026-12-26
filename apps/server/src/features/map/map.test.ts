import { API_BASE, newSyncFields, type CampaignMap, type MapAsset, type MapMarker, type MapVersion } from "@dmsp/shared";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { expect, it } from "vitest";
import { buildApp } from "../../core/app.js";
import { openDb } from "../../db/db.js";

function png() {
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

it("uploads campaign assets, handles shared and version-specific markers, and syncs writes", async () => {
  const appDataDir = await mkdtemp(join(tmpdir(), "dmsp-maps-"));
  const db = openDb(":memory:");
  const app = buildApp({ db, config: { port: 0, host: "127.0.0.1", fivetoolsDataDir: null, appDataDir } });
  try {
    const { id: campaignId, createdAt, updatedAt } = newSyncFields();
    const entityId = crypto.randomUUID();
    const otherCampaign = crypto.randomUUID();
    const campaign = db.prepare("INSERT INTO campaigns (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)");
    campaign.run(campaignId, "Test Campaign", createdAt, updatedAt);
    campaign.run(otherCampaign, "Other Campaign", createdAt, updatedAt);
    db.prepare(`INSERT INTO entities (id, campaign_id, created_at, updated_at, type, name, summary)
      VALUES (?, ?, ?, ?, 'location', 'Camp', 'A test location')`).run(entityId, campaignId, createdAt, updatedAt);
    const base = API_BASE + "/campaigns/" + campaignId;
    const maps = base + "/maps";
    const assets = base + "/assets";

    async function upload(bytes: Buffer, fileName: string, type: string) {
      const boundary = "test-map-boundary";
      const assetId = crypto.randomUUID();
      const payload = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="id"\r\n\r\n${assetId}\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: ${type}\r\n\r\n`),
        bytes, Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const response = await app.inject({
        method: "POST", url: assets, payload, headers: { "content-type": "multipart/form-data; boundary=" + boundary },
      });
      return { response, assetId };
    }

    const bytes = png();
    const { response: image, assetId } = await upload(bytes, "generated.png", "application/octet-stream");
    expect(image.statusCode, image.payload).toBe(201);
    const asset = image.json<MapAsset>();
    expect(asset).toMatchObject({ id: assetId, campaignId, width: 2, height: 1, mimeType: "image/png", byteSize: bytes.length });
    const assetResponse = await app.inject(assets + "/" + asset.id);
    expect(assetResponse.headers["content-type"]).toBe("image/png");
    expect(assetResponse.rawPayload).toEqual(bytes);
    expect((await app.inject(API_BASE + "/campaigns/" + otherCampaign + "/assets/" + asset.id)).statusCode).toBe(404);
    const etag = assetResponse.headers.etag as string;
    expect(etag).toBe(`"${asset.id}.0.${bytes.length}"`);
    expect(assetResponse.headers["cache-control"]).toBe("private, no-cache");
    const revalidated = await app.inject({ url: assets + "/" + asset.id, headers: { "if-none-match": `"other", W/${etag}` } });
    expect(revalidated.statusCode).toBe(304);
    expect(revalidated.rawPayload).toHaveLength(0);
    expect(revalidated.headers["content-security-policy"]).toBe("sandbox");
    expect(assetResponse.headers["content-security-policy"]).toBe("sandbox");
    expect(assetResponse.headers["content-disposition"]).toBeUndefined();
    expect((await app.inject({ url: assets + "/" + asset.id, headers: { "if-none-match": `"${asset.id}.1.${bytes.length}"` } })).statusCode).toBe(200);
    expect((await app.inject({
      url: API_BASE + "/campaigns/" + otherCampaign + "/assets/" + asset.id, headers: { "if-none-match": etag },
    })).statusCode).toBe(404);

    const { response: pdf } = await upload(Buffer.from("%PDF-1.7\n%%EOF"), "test.pdf", "application/pdf");
    expect(pdf.statusCode, pdf.payload).toBe(201);
    expect(pdf.json()).toMatchObject({ mimeType: "application/pdf", width: null, height: null });
    expect((await app.inject(assets + "/" + pdf.json().id)).headers).toMatchObject({
      "content-type": "application/pdf", "content-security-policy": "sandbox",
      "content-disposition": "attachment; filename*=UTF-8''test.pdf",
    });
    const { response: invalid } = await upload(Buffer.from("not an image"), "invalid.png", "image/png");
    expect(invalid.statusCode).toBe(415);

    const postMap = async (name: string) => {
      const result = await app.inject({ method: "POST", url: maps, payload: { ...newSyncFields(), campaignId, name } });
      expect(result.statusCode, result.payload).toBe(201);
      return result.json<CampaignMap>();
    };
    const map = await postMap("Island");
    const child = await postMap("Dungeon");
    const url = maps + "/" + map.id;
    const firstPage = await app.inject(maps + "?limit=1");
    const { items, nextCursor } = firstPage.json();
    expect(items).toHaveLength(1);
    expect(nextCursor).toBe(items[0].id);
    expect((await app.inject(maps + "?limit=1&cursor=" + nextCursor)).json().nextCursor).toBeNull();

    const update = await app.inject({ method: "PUT", url, payload: { ...map, name: "Outer Island" } });
    expect(update.statusCode, update.payload).toBe(200);
    expect((await app.inject(url)).json()).toMatchObject({ name: "Outer Island", version: 1 });

    const versionData = { campaignId, mapId: map.id, width: 2, height: 1, assetId: asset.id };
    for (const name of ["Before", "After"]) {
      const result = await app.inject({
        method: "POST", url: url + "/versions", payload: { ...newSyncFields(), ...versionData, name },
      });
      expect(result.statusCode, result.payload).toBe(201);
    }
    const versions = (await app.inject(url + "/versions")).json<{ items: MapVersion[] }>().items;
    expect(versions.map(version => version.name).sort()).toEqual(["After", "Before"]);
    const version = versions[0]!;
    expect((await app.inject({
      method: "PUT", url: url + "/versions/" + version.id, payload: { ...version, sort: 4 },
    })).json()).toMatchObject({ sort: 4, version: 1 });

    const markers = url + "/markers";
    const addMarker = await app.inject({
      method: "POST", url: markers,
      payload: {
        ...newSyncFields(), campaignId, mapId: map.id, kind: "party", label: "Camp",
        x: 0.25, y: 0.75, childMapId: child.id, entityId,
      },
    });
    expect(addMarker.statusCode, addMarker.payload).toBe(201);
    const marker = addMarker.json<MapMarker>();
    expect(marker.mapVersionId).toBeNull();
    for (const entry of versions) {
      const foundVersion = (await app.inject(url + "/versions/" + entry.id)).json<MapVersion>();
      expect((await app.inject(maps + "/" + foundVersion.mapId + "/markers")).json().items).toEqual([marker]);
    }
    const markerUrl = markers + "/" + marker.id;
    expect((await app.inject(markerUrl + "/entity")).json()).toMatchObject({ name: "Camp", summary: "A test location" });
    const scopedPayload = {
      ...newSyncFields(), campaignId, mapId: map.id, mapVersionId: version.id,
      kind: "note", label: "Only on this image", x: 0.1, y: 0.1,
    };
    const scoped = await app.inject({ method: "POST", url: markers, payload: scopedPayload });
    expect(scoped.statusCode, scoped.payload).toBe(201);
    expect(scoped.json()).toMatchObject({ mapVersionId: version.id });
    const wrongMap = await app.inject({
      method: "POST", url: maps + "/" + child.id + "/markers",
      payload: { ...scopedPayload, ...newSyncFields(), mapId: child.id },
    });
    expect(wrongMap.statusCode).toBe(400);
    const deleteVersion = await app.inject({
      method: "DELETE", url: url + "/versions/" + version.id, payload: { version: 1 },
    });
    expect(deleteVersion.statusCode).toBe(200);
    expect((await app.inject(markers + "/" + scopedPayload.id)).statusCode).toBe(404);
    expect((await app.inject(markers)).json().items).toEqual([marker]);
    expect(db.prepare("SELECT version FROM change_log WHERE record_id = ? ORDER BY seq").all(scopedPayload.id))
      .toEqual([{ version: 0 }, { version: 1 }]);
    const move = await app.inject({ method: "PUT", url: markerUrl, payload: { ...marker, x: 0.5, hidden: true } });
    expect(move.json()).toMatchObject({ x: 0.5, hidden: true, version: 1 });
    const stale = await app.inject({ method: "PUT", url: markerUrl, payload: marker });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ error: { code: "version_conflict" } });
    expect((await app.inject({ method: "DELETE", url: markerUrl, payload: { version: 0 } })).statusCode).toBe(409);

    await app.inject({ method: "DELETE", url: maps + "/" + child.id, payload: { version: 0 } });
    expect((await app.inject(markerUrl)).json()).toMatchObject({ childMapId: null, version: 2 });
    const deletedMarker = await app.inject({ method: "DELETE", url: markerUrl, payload: { version: 2 } });
    expect(deletedMarker.json()).toMatchObject({ version: 3, deletedAt: expect.any(String) });
    expect((await app.inject(markerUrl + "/entity")).statusCode).toBe(404);
    expect((await app.inject(markers)).json().items).toEqual([]);
    const deleteMap = await app.inject({ method: "DELETE", url, payload: { version: 1 } });
    expect(deleteMap.json()).toMatchObject({ version: 2, deletedAt: expect.any(String) });
    expect((await app.inject(url)).statusCode).toBe(404);
    expect(db.prepare("SELECT COUNT(*) AS count FROM map_versions WHERE deleted_at IS NOT NULL").get()).toEqual({ count: 2 });
    expect(db.prepare("SELECT version FROM change_log WHERE record_id = ? ORDER BY seq").all(marker.id))
      .toEqual([0, 1, 2, 3].map(version => ({ version })));
  } finally {
    await app.close();
    db.close();
    await rm(appDataDir, { recursive: true, force: true });
  }
});

it("deletes unreferenced assets, blocks deleting in-use assets, and purges orphan assets", async () => {
  const appDataDir = await mkdtemp(join(tmpdir(), "dmsp-assets-gc-"));
  const db = openDb(":memory:");
  const app = buildApp({ db, config: { port: 0, host: "127.0.0.1", fivetoolsDataDir: null, appDataDir } });
  try {
    const { id: campaignId, createdAt, updatedAt } = newSyncFields();
    db.prepare("INSERT INTO campaigns (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)")
      .run(campaignId, "Asset GC", createdAt, updatedAt);
    const base = API_BASE + "/campaigns/" + campaignId;
    const assetsUrl = base + "/assets";

    async function upload() {
      const boundary = "gc-boundary";
      const assetId = crypto.randomUUID();
      const payload = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="id"\r\n\r\n${assetId}\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="img.png"\r\nContent-Type: image/png\r\n\r\n`),
        png(), Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const res = await app.inject({
        method: "POST", url: assetsUrl, payload, headers: { "content-type": "multipart/form-data; boundary=" + boundary },
      });
      expect(res.statusCode, res.body).toBe(201);
      return res.json<MapAsset>();
    }

    const mapAsset = await upload();
    const portraitAsset = await upload();
    const orphanA = await upload();
    const orphanB = await upload();

    // Link mapAsset to an active map version and portraitAsset to an active entity.
    const map = (await app.inject({
      method: "POST", url: base + "/maps", payload: { ...newSyncFields(), campaignId, name: "Keep" },
    })).json<CampaignMap>();
    const mapVersion = (await app.inject({
      method: "POST", url: `${base}/maps/${map.id}/versions`,
      payload: { ...newSyncFields(), campaignId, mapId: map.id, name: "v1", assetId: mapAsset.id, width: 2, height: 1 },
    })).json<MapVersion>();
    expect(mapVersion.assetId).toBe(mapAsset.id);

    const npcRes = await app.inject({
      method: "POST", url: base + "/entities",
      payload: { type: "npc", name: "Guard", imageAssetId: portraitAsset.id, data: {} },
    });
    expect(npcRes.statusCode, npcRes.body).toBe(201);

    // Deleting without ?version= fails with 400; wrong version fails with 409 version_conflict.
    expect((await app.inject({ method: "DELETE", url: `${assetsUrl}/${orphanA.id}` })).statusCode).toBe(400);
    expect((await app.inject({ method: "DELETE", url: `${assetsUrl}/${orphanA.id}?version=9` })).statusCode).toBe(409);

    // Deleting assets still referenced by an active map version or entity fails with 409 asset_in_use.
    const inUseMap = await app.inject({ method: "DELETE", url: `${assetsUrl}/${mapAsset.id}?version=0` });
    expect(inUseMap.statusCode).toBe(409);
    expect(inUseMap.json()).toMatchObject({ error: { code: "asset_in_use" } });
    const inUseEntity = await app.inject({ method: "DELETE", url: `${assetsUrl}/${portraitAsset.id}?version=0` });
    expect(inUseEntity.statusCode).toBe(409);
    expect(inUseEntity.json()).toMatchObject({ error: { code: "asset_in_use" } });

    // Deleting an unreferenced asset succeeds, logs a change, and removes the file on disk.
    const deletedA = await app.inject({ method: "DELETE", url: `${assetsUrl}/${orphanA.id}?version=0` });
    expect(deletedA.statusCode, deletedA.body).toBe(200);
    expect(deletedA.json()).toMatchObject({ id: orphanA.id, version: 1, deletedAt: expect.any(String) });
    expect(existsSync(join(appDataDir, "assets", campaignId, orphanA.id))).toBe(false);
    expect((await app.inject(`${assetsUrl}/${orphanA.id}`)).statusCode).toBe(404);
    expect(db.prepare("SELECT version FROM change_log WHERE table_name = 'assets' AND record_id = ? ORDER BY seq").all(orphanA.id))
      .toEqual([{ version: 0 }, { version: 1 }]);

    // Cleanup endpoint purges remaining orphan assets while preserving referenced ones.
    const cleaned = await app.inject({ method: "POST", url: `${assetsUrl}/cleanup` });
    expect(cleaned.statusCode, cleaned.body).toBe(200);
    expect(cleaned.json()).toEqual({ removed: [orphanB.id] });
    expect(existsSync(join(appDataDir, "assets", campaignId, orphanB.id))).toBe(false);
    expect(existsSync(join(appDataDir, "assets", campaignId, mapAsset.id))).toBe(true);
    expect(existsSync(join(appDataDir, "assets", campaignId, portraitAsset.id))).toBe(true);

    // Once the map version is deleted, cleanup purges mapAsset too.
    expect((await app.inject({
      method: "DELETE", url: `${base}/maps/${map.id}/versions/${mapVersion.id}`, payload: { version: 0 },
    })).statusCode).toBe(200);
    const cleanedAfter = await app.inject({ method: "POST", url: `${assetsUrl}/cleanup` });
    expect(cleanedAfter.json()).toEqual({ removed: [mapAsset.id] });
    expect(existsSync(join(appDataDir, "assets", campaignId, mapAsset.id))).toBe(false);
    expect(existsSync(join(appDataDir, "assets", campaignId, portraitAsset.id))).toBe(true);
  } finally {
    await app.close();
    db.close();
    await rm(appDataDir, { recursive: true, force: true });
  }
});
