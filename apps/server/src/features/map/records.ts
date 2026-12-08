import { z } from "zod";
import type { Db } from "../../db/db.js";

export function fail(statusCode: number, code: string, message: string): never {
  throw Object.assign(new Error(message), { statusCode, code });
}

export function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) fail(400, "invalid_request", result.error.message);
  return result.data;
}

export function requireCampaign(db: Db, id: string): void {
  if (!db.prepare("SELECT 1 FROM campaigns WHERE id = ? AND deleted_at IS NULL").get(id)) {
    fail(404, "not_found", "Campaign not found.");
  }
}

export type Row = Record<string, unknown> & { id: string; version: number };

export function camelCase(key: string) {
  return key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

export function decode(row: Row) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [
    camelCase(key), key === "hidden" ? Boolean(value) : value,
  ]));
}
