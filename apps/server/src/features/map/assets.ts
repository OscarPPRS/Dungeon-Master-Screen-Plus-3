import { API_BASE, ROUTES, MapAsset } from "@dmsp/shared";
import multipart from "@fastify/multipart";
import type { FastifyPluginAsync } from "fastify";
import { imageSize } from "image-size";
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { AppDeps } from "../../core/app.js";
import { recordChange, type Db } from "../../db/db.js";
import { decode, fail, parse, requireCampaign, type Row } from "./records.js";

const MAX_BYTES = 50 * 1024 * 1024;
const Id = z.string().uuid();
const Params = z.object({ campaignId: Id, id: Id.optional() });
const ItemParams = z.object({ campaignId: Id, id: Id });
const DeleteQuery = z.object({
  version: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().nonnegative()),
});
const assetDirs = new WeakMap<Db, string>();

function resolveAssetRoot(db: Db, appDataDir?: string): string | undefined {
  const dir = appDataDir || assetDirs.get(db);
  return dir || undefined;
}

export function isAssetReferenced(db: Db, campaignId: string, assetId: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM map_versions WHERE campaign_id = ? AND asset_id = ? AND deleted_at IS NULL LIMIT 1")
      .get(campaignId, assetId) ||
    db.prepare("SELECT 1 FROM entities WHERE campaign_id = ? AND image_asset_id = ? AND deleted_at IS NULL LIMIT 1")
      .get(campaignId, assetId),
  );
}

/** Soft-deletes an asset inside the caller's transaction if no active map version or entity references it. */
export function softDeleteAssetIfUnreferenced(
  db: Db,
  campaignId: string,
  assetId: string,
  now = new Date().toISOString(),
): boolean {
  const row = db.prepare("SELECT id, version FROM assets WHERE campaign_id = ? AND id = ? AND deleted_at IS NULL")
    .get(campaignId, assetId) as Row | undefined;
  if (!row || isAssetReferenced(db, campaignId, assetId)) return false;
  const next = row.version + 1;
  db.prepare("UPDATE assets SET deleted_at = ?, updated_at = ?, version = ? WHERE id = ?")
    .run(now, now, next, row.id);
  recordChange(db, "assets", row.id, next);
  return true;
}

export async function removeAssetFile(db: Db, campaignId: string, assetId: string, appDataDir?: string): Promise<void> {
  const root = resolveAssetRoot(db, appDataDir);
  if (!root) return;
  const target = join(root, "assets", Id.parse(campaignId), Id.parse(assetId));
  await rm(target, { force: true });
}

export async function removeCampaignAssets(db: Db, campaignId: string, appDataDir?: string): Promise<void> {
  const root = resolveAssetRoot(db, appDataDir);
  if (!root) return;
  const dir = join(root, "assets", Id.parse(campaignId));
  await rm(dir, { recursive: true, force: true });
}

/** Soft-deletes and removes files for all assets in a campaign not referenced by active map versions or entities. */
export async function purgeOrphanAssets(db: Db, campaignId: string, appDataDir?: string): Promise<string[]> {
  const parsedCampaignId = Id.parse(campaignId);
  const removed = db.transaction(() => {
    const orphans = db.prepare(`
      SELECT a.id, a.version FROM assets a
      WHERE a.campaign_id = ? AND a.deleted_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM map_versions mv
          WHERE mv.campaign_id = a.campaign_id AND mv.asset_id = a.id AND mv.deleted_at IS NULL
        )
        AND NOT EXISTS (
          SELECT 1 FROM entities e
          WHERE e.campaign_id = a.campaign_id AND e.image_asset_id = a.id AND e.deleted_at IS NULL
        )
    `).all(parsedCampaignId) as Row[];
    if (!orphans.length) return [] as string[];
    const now = new Date().toISOString();
    const softDelete = db.prepare("UPDATE assets SET deleted_at = ?, updated_at = ?, version = ? WHERE id = ?");
    for (const row of orphans) {
      const next = row.version + 1;
      softDelete.run(now, now, next, row.id);
      recordChange(db, "assets", row.id, next);
    }
    return orphans.map(row => row.id);
  }).immediate();
  for (const id of removed) {
    await removeAssetFile(db, parsedCampaignId, id, appDataDir);
  }
  return removed;
}
const imageTypes = new Map([
  ["png", "image/png"], ["jpg", "image/jpeg"], ["gif", "image/gif"],
  ["webp", "image/webp"], ["bmp", "image/bmp"], ["avif", "image/avif"],
]);

function inspectFile(bytes: Buffer): Pick<MapAsset, "mimeType" | "width" | "height"> {
  if (bytes.subarray(0, 5).toString() === "%PDF-") {
    return { mimeType: "application/pdf", width: null, height: null };
  }
  let dimensions: ReturnType<typeof imageSize> | undefined;
  try {
    dimensions = imageSize(bytes);
  } catch {
    // Invalid or unsupported file header.
  }
  const mimeType = dimensions?.type && imageTypes.get(dimensions.type);
  if (!mimeType || !dimensions?.width || !dimensions.height) {
    fail(415, "unsupported_media_type", "Upload a PNG, JPEG, GIF, WebP, BMP, AVIF or PDF file.");
  }
  const rotated = (dimensions.orientation ?? 0) >= 5;
  return {
    mimeType,
    width: rotated ? dimensions.height : dimensions.width,
    height: rotated ? dimensions.width : dimensions.height,
  };
}

export const assetRoutes: FastifyPluginAsync<AppDeps> = async (app, { db, config }) => {
  if (config.appDataDir) assetDirs.set(db, config.appDataDir);
  await app.register(multipart, { limits: { fileSize: MAX_BYTES + 1, files: 1, fields: 1, fieldSize: 128 } });
  const path = API_BASE + ROUTES.assets;
  app.post(path, async (req, reply) => {
    const { campaignId } = parse(Params, req.params);
    requireCampaign(db, campaignId);
    let id: string = randomUUID();
    let file: { bytes: Buffer; name: string } | undefined;
    for await (const part of req.parts()) {
      if (part.type === "file") {
        file = { bytes: await part.toBuffer(), name: part.filename };
      } else if (part.fieldname === "id" && !part.valueTruncated) {
        id = parse(Id, part.value);
      } else {
        fail(400, "invalid_request", "Expected a file and an optional asset ID.");
      }
    }
    if (!file?.bytes.length) fail(400, "invalid_request", "A non-empty file is required.");
    if (file.bytes.length > MAX_BYTES) fail(413, "file_too_large", "The file exceeds 50 MB.");
    const metadata = inspectFile(file.bytes);
    const now = new Date().toISOString();
    const asset: MapAsset = {
      id, campaignId, fileName: file.name, byteSize: file.bytes.length, ...metadata,
      createdAt: now, updatedAt: now, version: 0, deletedAt: null,
    };
    const dir = join(config.appDataDir, "assets", campaignId);
    const target = join(dir, id);
    if (db.prepare("SELECT 1 FROM assets WHERE id = ?").get(id)) {
      fail(409, "version_conflict", "This asset ID already exists.");
    }
    await mkdir(dir, { recursive: true });
    const handle = await open(target, "wx").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST") fail(409, "version_conflict", "This asset ID already exists.");
      throw error;
    });
    try {
      try {
        await handle.writeFile(file.bytes);
      } finally {
        await handle.close();
      }
      db.transaction(() => {
        requireCampaign(db, campaignId);
        if (db.prepare("SELECT 1 FROM assets WHERE id = ?").get(id)) {
          fail(409, "version_conflict", "This asset ID already exists.");
        }
        db.prepare(`INSERT INTO assets
          (id, campaign_id, created_at, updated_at, version, file_name, mime_type, byte_size, width, height)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(id, campaignId, now, now, 0, asset.fileName, asset.mimeType, asset.byteSize, asset.width, asset.height);
        recordChange(db, "assets", id, 0);
      })();
    } catch (error) {
      await rm(target, { force: true });
      throw error;
    }
    return reply.code(201).send(asset);
  });

  app.get(path + "/:id", async (req, reply) => {
    const { campaignId, id } = parse(Params, req.params);
    requireCampaign(db, campaignId);
    const row = db.prepare("SELECT * FROM assets WHERE campaign_id = ? AND id = ? AND deleted_at IS NULL")
      .get(campaignId, id) as Parameters<typeof decode>[0] | undefined;
    if (!row) fail(404, "not_found", "Asset not found.");
    const asset = MapAsset.parse(decode(row));
    const target = join(config.appDataDir, "assets", campaignId, asset.id);
    const file = await stat(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") fail(404, "not_found", "Asset file not found.");
      throw error;
    });
    // Files are written once per ID, so the record version and size identify the bytes. Clients keep a
    // copy but revalidate each use: a retired asset answers 404 instead of a stale image.
    const etag = `"${asset.id}.${asset.version}.${file.size}"`;
    // Uploaded files never act as part of the app: opened directly they get an opaque origin, and PDFs
    // (which browsers may open in a scriptable viewer) are only downloaded.
    reply.header("etag", etag).header("cache-control", "private, no-cache")
      .header("x-content-type-options", "nosniff").header("content-security-policy", "sandbox");
    if (asset.mimeType === "application/pdf") {
      const name = encodeURIComponent(asset.fileName).replace(/['()*]/g, char => "%" + char.charCodeAt(0).toString(16));
      reply.header("content-disposition", `attachment; filename*=UTF-8''${name}`);
    }
    const match = req.headers["if-none-match"];
    if (match?.split(",").some(value => value.trim().replace(/^W\//, "") === etag)) return reply.code(304).send();
    return reply.type(asset.mimeType).header("content-length", file.size).send(createReadStream(target));
  });

  app.delete(path + "/:id", async (req) => {
    const { campaignId, id } = parse(ItemParams, req.params);
    const { version } = parse(DeleteQuery, req.query);
    const deleted = db.transaction(() => {
      requireCampaign(db, campaignId);
      const row = db.prepare("SELECT * FROM assets WHERE campaign_id = ? AND id = ? AND deleted_at IS NULL")
        .get(campaignId, id) as Row | undefined;
      if (!row) fail(404, "not_found", "Asset not found.");
      if (row.version !== version) fail(409, "version_conflict", "Asset version has changed.");
      if (isAssetReferenced(db, campaignId, id)) {
        fail(409, "asset_in_use", "Asset is still referenced by an active map version or entity.");
      }
      const now = new Date().toISOString();
      const next = row.version + 1;
      db.prepare("UPDATE assets SET deleted_at = ?, updated_at = ?, version = ? WHERE id = ?")
        .run(now, now, next, id);
      recordChange(db, "assets", id, next);
      return MapAsset.parse(decode({ ...row, version: next, updated_at: now, deleted_at: now }));
    }).immediate();
    await removeAssetFile(db, campaignId, id, config.appDataDir);
    return deleted;
  });

  app.post(path + "/cleanup", async (req) => {
    const { campaignId } = parse(Params, req.params);
    requireCampaign(db, campaignId);
    const removed = await purgeOrphanAssets(db, campaignId, config.appDataDir);
    return { removed };
  });
};
