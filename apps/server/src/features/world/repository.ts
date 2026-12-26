import { Campaign, Entity, NameCulture, extractMentions, type EntityIndexEntry } from "@dmsp/shared";
import type { z } from "zod";
import { recordChange, type Db } from "../../db/db.js";

export class WorldError extends Error {
  constructor(public statusCode: number, public code: string, message: string) {
    super(message);
  }
}

export function notFound(): never {
  throw new WorldError(404, "not_found", "Record not found");
}

export function invalid(message: string): never {
  throw new WorldError(400, "validation_error", message);
}

/** Checks that a reference field on an entity points at an active entity of an allowed type in the same campaign. */
export function checkReference(
  entity: Entity,
  field: string,
  id: string | null,
  previous: string | null | undefined,
  types: string[],
  getEntity: (id: string) => Entity | undefined,
): void {
  if (id === null || id === previous) return;
  const target = getEntity(id);
  if (!target || target.deletedAt !== null || target.campaignId !== entity.campaignId || target.id === entity.id ||
      !types.includes(target.type)) {
    invalid(`${field} must reference an active ${types.join(", ")} in the same campaign`);
  }
}

/** Validates cross-entity references (NPC home/faction, shop owner, item holder). */
export function validateEntityReferences(
  entity: Entity,
  current: Entity | undefined,
  getEntity: (id: string) => Entity | undefined,
): void {
  if (entity.type === "npc") {
    checkReference(entity, "data.homeLocationId", entity.data.homeLocationId,
      current?.type === "npc" ? current.data.homeLocationId : undefined, ["location"], getEntity);
    checkReference(entity, "data.factionId", entity.data.factionId,
      current?.type === "npc" ? current.data.factionId : undefined, ["faction"], getEntity);
  }
  if (entity.type === "shop") {
    checkReference(entity, "data.ownerId", entity.data.ownerId,
      current?.type === "shop" ? current.data.ownerId : undefined, ["npc"], getEntity);
  }
  if (entity.type === "item") {
    checkReference(entity, "data.holderId", entity.data.holderId,
      current?.type === "item" ? current.data.holderId : undefined, ["npc", "pc", "location"], getEntity);
  }
}

type RecordFields = { id: string; version: number };
type FilterValue = string | number | null;

export function syncedStore<T extends RecordFields>(
  db: Db,
  table: string,
  schema: z.ZodType<T>,
  fields: string[],
  jsonFields: string[] = [],
) {
  const keys = ["id", "createdAt", "updatedAt", "version", "deletedAt", ...fields];
  const columns = keys.map((key) => key.replace(/[A-Z]/g, (letter) => "_" + letter.toLowerCase()));
  const projection = columns.map((column, index) => `"${column}" AS "${keys[index]}"`).join(", ");
  const select = `SELECT ${projection} FROM ${table}`;
  const byId = db.prepare(`${select} WHERE id = ?`);
  const insert = db.prepare(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${keys.map((key) => "@" + key).join(", ")})`,
  );
  const update = db.prepare(
    `UPDATE ${table} SET ${columns.slice(1).map((column, index) => `${column} = @${keys[index + 1]}`).join(", ")} WHERE id = @id`,
  );

  function decode(row: Record<string, unknown>): T {
    for (const field of jsonFields) row[field] = JSON.parse(row[field] as string);
    return schema.parse(row);
  }

  return {
    get(id: string): T | undefined {
      const row = byId.get(id) as Record<string, unknown> | undefined;
      return row && decode(row);
    },
    list(conditions: string[], parameters: FilterValue[], limit?: number): T[] {
      const where = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
      const sql = select + where + " ORDER BY id" + (limit === undefined ? "" : " LIMIT ?");
      const rows = db.prepare(sql).all(...parameters, ...(limit === undefined ? [] : [limit]));
      return (rows as Record<string, unknown>[]).map(decode);
    },
    save(record: T, creating: boolean): T {
      const validated = schema.parse(record);
      const encoded: Record<string, unknown> = { ...validated };
      for (const field of jsonFields) encoded[field] = JSON.stringify(encoded[field]);
      (creating ? insert : update).run(encoded);
      recordChange(db, table, validated.id, validated.version);
      return validated;
    },
  };
}

export function worldRepository(db: Db) {
  db.function("world_lower", { deterministic: true }, (value: string) => value.toLowerCase());

  const campaigns = syncedStore<Campaign>(db, "campaigns", Campaign, ["name", "description", "currentDate"]);
  const entities = syncedStore<Entity>(db, "entities", Entity, [
    "campaignId", "type", "name", "summary", "body", "imageAssetId", "tags", "parentId", "data",
  ], ["tags", "data"]);
  const cultures = syncedStore<NameCulture>(db, "name_cultures", NameCulture,
    ["campaignId", "name", "lists", "used"], ["lists", "used"]);

  const clearMentions = db.prepare("DELETE FROM mentions WHERE source_id = ?");
  const insertMention = db.prepare("INSERT INTO mentions (source_id, target_kind, target, label) VALUES (?, ?, ?, ?)");
  const indexColumns = `entities.id, entities.campaign_id AS campaignId, entities.type, entities.name,
    entities.parent_id AS parentId, entities.image_asset_id AS imageAssetId,
    (SELECT p.name FROM entities p WHERE p.id = entities.parent_id AND p.deleted_at IS NULL) AS parentName`;
  const backlinks = db.prepare(`
    SELECT m.label, ${indexColumns}
    FROM mentions m JOIN entities ON entities.id = m.source_id
    WHERE m.target_kind = 'entity' AND m.target = ?
      AND entities.campaign_id = ? AND entities.deleted_at IS NULL
    ORDER BY m.source_id, m.rowid
  `);

  return {
    campaigns,
    entities,
    cultures,
    entityIndex(conditions: string[], parameters: FilterValue[], limit: number, order = "id"): EntityIndexEntry[] {
      return db.prepare(`SELECT ${indexColumns} FROM entities WHERE ${conditions.join(" AND ")} ORDER BY ${order} LIMIT ?`)
        .all(...parameters, limit) as EntityIndexEntry[];
    },
    rewriteMentions(entity: Entity) {
      clearMentions.run(entity.id);
      for (const { label, target } of extractMentions(entity.body)) {
        insertMention.run(entity.id, target.kind, target.kind === "entity" ? target.id : target.ref, label);
      }
    },
    backlinks(campaignId: string, id: string) {
      const sources = new Map<string, { entity: EntityIndexEntry; labels: string[] }>();
      for (const { label, ...entity } of backlinks.all(id, campaignId) as (EntityIndexEntry & { label: string })[]) {
        const source = sources.get(entity.id);
        if (source) source.labels.push(label);
        else sources.set(entity.id, { entity, labels: [label] });
      }
      return [...sources.values()];
    },
  };
}
