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
import { recordChange } from "../../db/db.js";
import { decode, fail, parse, requireCampaign } from "./records.js";

const MAX_BYTES = 50 * 1024 * 1024;
const Id = z.string().uuid();
const Params = z.object({ campaignId: Id, id: Id.optional() });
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
    return reply.type(asset.mimeType).header("content-length", file.size)
      .header("x-content-type-options", "nosniff").send(createReadStream(target));
  });
};
