import { API_BASE, ROUTES, CampaignMap, MapMarker, MapVersion, type SyncFields } from "@dmsp/shared";
import type { FastifyInstance, FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../../core/app.js";
import { recordChange, type Db } from "../../db/db.js";
import { assetRoutes } from "./assets.js";
import { camelCase, decode, fail, parse, requireCampaign, type Row } from "./records.js";

const Id = z.string().uuid();
const Params = z.object({ campaignId: Id, mapId: Id.optional(), id: Id.optional() });
const Pagination = z.object({
  cursor: Id.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

type Table = "maps" | "map_versions" | "map_markers";
type ScopedRecord = SyncFields & { campaignId: string };

function liveMap(db: Db, campaignId: string, id: string): Row | undefined {
  return db.prepare("SELECT * FROM maps WHERE campaign_id = ? AND id = ? AND deleted_at IS NULL")
    .get(campaignId, id) as Row | undefined;
}

function checkEntity(db: Db, campaignId: string, id: string | null, locationOnly = false) {
  if (id && !db.prepare(
    "SELECT 1 FROM entities WHERE campaign_id = ? AND id = ? AND deleted_at IS NULL AND (NOT ? OR type = 'location')",
  ).get(campaignId, id, Number(locationOnly))) {
    fail(400, "invalid_reference", "The linked entity is unavailable in this campaign.");
  }
}

function deleteRecord(db: Db, table: Table, row: Row, now: string) {
  db.prepare(`UPDATE ${table} SET deleted_at = ?, updated_at = ?, version = ? WHERE id = ?`)
    .run(now, now, row.version + 1, row.id);
  recordChange(db, table, row.id, row.version + 1);
}

// The campaign is part of each filter so SQLite can use the (campaign_id, ...) indexes.
function deleteMapContents(db: Db, map: Row, now: string) {
  for (const table of ["map_versions", "map_markers"] as const) {
    const rows = db.prepare(`SELECT id, version FROM ${table}
      WHERE campaign_id = ? AND map_id = ? AND deleted_at IS NULL`).all(map.campaign_id, map.id) as Row[];
    for (const row of rows) deleteRecord(db, table, row, now);
  }
  const links = db.prepare(`SELECT id, version FROM map_markers
    WHERE campaign_id = ? AND child_map_id = ? AND deleted_at IS NULL`).all(map.campaign_id, map.id) as Row[];
  for (const link of links) {
    db.prepare("UPDATE map_markers SET child_map_id = NULL, updated_at = ?, version = ? WHERE id = ?")
      .run(now, link.version + 1, link.id);
    recordChange(db, "map_markers", link.id, link.version + 1);
  }
}

function registerCrud<T extends ScopedRecord>(
  app: FastifyInstance, db: Db, table: Table, path: string,
  schema: z.ZodType<T>, columns: string[],
  validate: (record: T) => void,
) {
  const nested = table !== "maps";
  const scope = "campaign_id = ? AND deleted_at IS NULL" + (nested ? " AND map_id = ?" : "");
  const find = db.prepare(`SELECT * FROM ${table} WHERE ${scope} AND id = ?`);
  const list = db.prepare(`SELECT * FROM ${table} WHERE ${scope} AND id > ? ORDER BY id LIMIT ?`);
  const insertColumns = ["id", "campaign_id", "created_at", "updated_at", "version", ...columns];
  const insert = db.prepare(`INSERT INTO ${table} (${insertColumns.join(", ")})
    VALUES (${insertColumns.map(() => "?").join(", ")})`);
  const update = db.prepare(`UPDATE ${table} SET updated_at = ?, version = ?,
    ${columns.map(column => column + " = ?").join(", ")} WHERE id = ?`);

  function scopeArgs(params: z.infer<typeof Params>) {
    requireCampaign(db, params.campaignId);
    if (!nested) return [params.campaignId];
    if (!params.mapId || !liveMap(db, params.campaignId, params.mapId)) {
      fail(404, "not_found", "Map not found.");
    }
    return [params.campaignId, params.mapId];
  }

  function requireRecord(params: z.infer<typeof Params>) {
    const row = find.get(...scopeArgs(params), params.id) as Row | undefined;
    if (!row) fail(404, "not_found", "Map record not found.");
    return row;
  }

  function values(record: T) {
    const fields = record as Record<string, unknown>;
    return columns.map(column => {
      const value = fields[camelCase(column)];
      return typeof value === "boolean" ? Number(value) : value;
    });
  }

  function checkVersion(row: Row, version: number) {
    if (row.version !== version) fail(409, "version_conflict", "This record has changed.");
  }

  const write = db.transaction((params: z.infer<typeof Params>, body: unknown) => {
    const args = scopeArgs(params);
    const record = parse(schema, body);
    if (record.campaignId !== params.campaignId || (params.id && record.id !== params.id) ||
        (nested && (!("mapId" in record) || record.mapId !== params.mapId)) || record.deletedAt !== null) {
      fail(400, "invalid_request", "The record does not match the route or is marked deleted.");
    }
    const now = new Date().toISOString();
    if (params.id) {
      const row = requireRecord(params);
      checkVersion(row, record.version);
      validate(record);
      update.run(now, row.version + 1, ...values(record), record.id);
      recordChange(db, table, record.id, row.version + 1);
    } else {
      if (db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(record.id)) {
        fail(409, "version_conflict", "This record ID already exists.");
      }
      if (record.version !== 0) fail(409, "version_conflict", "New records start at version 0.");
      validate(record);
      insert.run(record.id, params.campaignId, now, now, 0, ...values(record));
      recordChange(db, table, record.id, 0);
    }
    return decode(find.get(...args, record.id) as Row);
  });

  app.get(path, async req => {
    const args = scopeArgs(parse(Params, req.params));
    const { cursor, limit } = parse(Pagination, req.query);
    const rows = list.all(...args, cursor ?? "", limit + 1) as Row[];
    const items = rows.slice(0, limit);
    return { items: items.map(decode), nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  });
  app.get(path + "/:id", async req => decode(requireRecord(parse(Params, req.params))));
  app.post(path, async (req, reply) => reply.code(201).send(write(parse(Params, req.params), req.body)));
  app.put(path + "/:id", async req => write(parse(Params, req.params), req.body));
  const remove = db.transaction((params: z.infer<typeof Params>, version: number) => {
    const row = requireRecord(params);
    checkVersion(row, version);
    const now = new Date().toISOString();
    deleteRecord(db, table, row, now);
    if (table === "maps") deleteMapContents(db, row, now);
    if (table === "map_versions") {
      const markers = db.prepare("SELECT id, version FROM map_markers WHERE map_version_id = ? AND deleted_at IS NULL")
        .all(row.id) as Row[];
      for (const marker of markers) deleteRecord(db, "map_markers", marker, now);
    }
    return decode({ ...row, version: row.version + 1, updated_at: now, deleted_at: now });
  });
  app.delete(path + "/:id", async req => {
    const { version } = parse(z.object({ version: z.number().int().nonnegative() }), req.body);
    return remove(parse(Params, req.params), version);
  });
}

type Ordered = { id: string; name: string; sort: number };

/**
 * Same order as the clients' `sort, name.localeCompare` over pages read by ID: the sort is stable, so
 * complete ties keep ID order. Only the compact columns of the lowest `sort` are read.
 */
function firstBySort(rows: Ordered[]) {
  return rows.reduce<Ordered | undefined>((best, row) => !best || row.name.localeCompare(best.name) < 0 ? row : best, undefined);
}

function coverQueries(db: Db) {
  const live = "campaign_id = ? AND deleted_at IS NULL";
  const maps = db.prepare(`SELECT id, name, sort FROM maps WHERE ${live}
    AND sort = (SELECT MIN(sort) FROM maps WHERE ${live}) ORDER BY id`);
  const versions = db.prepare(`SELECT id, name, sort FROM map_versions WHERE ${live} AND map_id = ?
    AND sort = (SELECT MIN(sort) FROM map_versions WHERE ${live} AND map_id = ?) ORDER BY id`);
  const map = db.prepare(`SELECT * FROM maps WHERE ${live} AND id = ?`);
  const version = db.prepare(`SELECT * FROM map_versions WHERE ${live} AND id = ?`);
  return (campaignId: string) => {
    const first = firstBySort(maps.all(campaignId, campaignId) as Ordered[]);
    if (!first) return { map: null, version: null };
    const chosen = firstBySort(versions.all(campaignId, first.id, campaignId, first.id) as Ordered[]);
    return {
      map: decode(map.get(campaignId, first.id) as Row),
      version: chosen ? decode(version.get(campaignId, chosen.id) as Row) : null,
    };
  };
}

const mapRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const { db } = deps;
  const path = API_BASE + ROUTES.maps;
  const cover = coverQueries(db);
  // The first map and its first version, for the campaign home. Static, so it wins over `/:id`.
  app.get(path + "/cover", async req => {
    const { campaignId } = parse(Params, req.params);
    requireCampaign(db, campaignId);
    return db.transaction(() => cover(campaignId))();
  });
  registerCrud<CampaignMap>(app, db, "maps", path, CampaignMap, ["name", "location_entity_id", "sort", "scale_width", "scale_unit"],
    map => checkEntity(db, map.campaignId, map.locationEntityId, true));
  registerCrud<MapVersion>(app, db, "map_versions", path + "/:mapId/versions", MapVersion,
    ["map_id", "name", "asset_id", "width", "height", "sort"], version => {
      const asset = db.prepare("SELECT width, height FROM assets WHERE campaign_id = ? AND id = ? AND deleted_at IS NULL")
        .get(version.campaignId, version.assetId) as { width: number | null; height: number | null } | undefined;
      if (asset?.width !== version.width || asset.height !== version.height) {
        fail(400, "invalid_reference", "Select an image asset with matching dimensions from this campaign.");
      }
    });
  registerCrud<MapMarker>(app, db, "map_markers", path + "/:mapId/markers", MapMarker,
    ["map_id", "map_version_id", "kind", "entity_id", "label", "icon", "x", "y", "child_map_id", "hidden"], marker => {
      checkEntity(db, marker.campaignId, marker.entityId);
      if (marker.mapVersionId && !db.prepare(
        "SELECT 1 FROM map_versions WHERE id = ? AND map_id = ? AND campaign_id = ? AND deleted_at IS NULL",
      ).get(marker.mapVersionId, marker.mapId, marker.campaignId)) {
        fail(400, "invalid_reference", "Select an available version of this map.");
      }
      if (marker.childMapId && (marker.childMapId === marker.mapId || !liveMap(db, marker.campaignId, marker.childMapId))) {
        fail(400, "invalid_reference", "Select another available map from this campaign.");
      }
    });
  const visibleGroups = db.prepare(`SELECT * FROM map_markers
    WHERE campaign_id = ? AND map_id = ? AND kind = 'party' AND hidden = 0 AND deleted_at IS NULL
      AND (map_version_id IS NULL OR map_version_id = ?)`);
  const Regroup = z.object({
    keep: Id,
    mapVersionId: Id,
    groups: z.array(z.object({ id: Id, version: z.number().int().nonnegative() })).min(2),
  });
  const regroup = db.transaction((campaignId: string, mapId: string, body: z.infer<typeof Regroup>) => {
    requireCampaign(db, campaignId);
    if (!liveMap(db, campaignId, mapId) || !db.prepare(
      "SELECT 1 FROM map_versions WHERE campaign_id = ? AND map_id = ? AND id = ? AND deleted_at IS NULL",
    ).get(campaignId, mapId, body.mapVersionId)) fail(404, "not_found", "Map version not found.");
    const groups = visibleGroups.all(campaignId, mapId, body.mapVersionId) as Row[];
    const expected = new Map(body.groups.map(group => [group.id, group.version]));
    if (expected.size !== groups.length || !expected.has(body.keep) ||
        groups.some(group => expected.get(group.id) !== group.version)) {
      fail(409, "version_conflict", "The party markers have changed.");
    }
    const now = new Date().toISOString();
    const removed = groups.filter(group => group.id !== body.keep);
    for (const group of removed) deleteRecord(db, "map_markers", group, now);
    return { removed: removed.map(group => group.id) };
  });
  app.post(path + "/:mapId/markers/regroup", async req => {
    const { campaignId, mapId } = parse(Params.extend({ mapId: Id }), req.params);
    return regroup(campaignId, mapId, parse(Regroup, req.body));
  });
  // Compact `{ id, name, type }` of the live entities linked by the pins shown on one image version:
  // shared pins plus that version's pins, without private pins when `hidden=false`. Cursor pages by ID.
  const LinkedQuery = Pagination.extend({
    limit: z.coerce.number().int().min(1).max(500).default(200),
    versionId: Id.optional(),
    hidden: z.enum(["true", "false"]).default("true"),
  });
  const linked = db.prepare(`SELECT e.id, e.name, e.type FROM entities e
    WHERE e.campaign_id = @campaignId AND e.deleted_at IS NULL AND e.id > @cursor AND e.id IN (
      SELECT m.entity_id FROM map_markers m
      WHERE m.campaign_id = @campaignId AND m.map_id = @mapId AND m.deleted_at IS NULL AND m.entity_id IS NOT NULL
        AND (m.map_version_id IS NULL OR m.map_version_id = @versionId) AND (@hidden OR m.hidden = 0))
    ORDER BY e.id LIMIT @limit`);
  app.get(path + "/:mapId/linked-entities", async req => {
    const { campaignId, mapId } = parse(Params, req.params);
    const { cursor, limit, versionId, hidden } = parse(LinkedQuery, req.query);
    requireCampaign(db, campaignId);
    if (!mapId || !liveMap(db, campaignId, mapId)) fail(404, "not_found", "Map not found.");
    const rows = linked.all({
      campaignId, mapId, cursor: cursor ?? "", versionId: versionId ?? null, hidden: Number(hidden === "true"), limit: limit + 1,
    }) as Array<{ id: string; name: string; type: string }>;
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  });
  app.get(path + "/:mapId/markers/:id/entity", async req => {
    const { campaignId, mapId, id } = parse(Params, req.params);
    requireCampaign(db, campaignId);
    const entity = db.prepare(`SELECT e.name, e.summary, e.body FROM entities e
      JOIN map_markers m ON m.entity_id = e.id AND m.campaign_id = e.campaign_id
      JOIN maps ON maps.id = m.map_id AND maps.campaign_id = m.campaign_id
      WHERE m.campaign_id = ? AND m.map_id = ? AND m.id = ?
        AND e.deleted_at IS NULL AND m.deleted_at IS NULL AND maps.deleted_at IS NULL`)
      .get(campaignId, mapId, id);
    if (!entity) fail(404, "not_found", "Linked entity not found.");
    return entity;
  });
  app.register(assetRoutes, deps);
};

export default mapRoutes;
