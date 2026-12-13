import { z } from "zod";
import { newUuid } from "./uuid.js";
export { isUuid, newUuid } from "./uuid.js";

/**
 * Fields every synced record carries (contract for T1 Sync).
 * - `id` is a client-generated UUID so the tablet can create records offline.
 * - `version` increments on every write; the server rejects stale writes (optimistic concurrency).
 * - `deletedAt` is a soft delete so deletions can be synced.
 */
export const SyncFields = z.object({
  id: z.string().uuid(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  version: z.number().int().nonnegative(),
  deletedAt: z.string().datetime().nullable(),
});
export type SyncFields = z.infer<typeof SyncFields>;

/** One row of the server change log. `seq` is a monotonically increasing cursor. */
export const ChangeLogEntry = z.object({
  seq: z.number().int().positive(),
  table: z.string(),
  recordId: z.string().uuid(),
  version: z.number().int().nonnegative(),
  changedAt: z.string().datetime(),
});
export type ChangeLogEntry = z.infer<typeof ChangeLogEntry>;

export function newSyncFields(now: Date = new Date()): SyncFields {
  const iso = now.toISOString();
  return { id: newUuid(), createdAt: iso, updatedAt: iso, version: 0, deletedAt: null };
}
