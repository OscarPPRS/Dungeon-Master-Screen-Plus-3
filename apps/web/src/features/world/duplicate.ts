import { newSyncFields, newUuid, type Entity } from "@dmsp/shared";

/** A copy of an entry as a new record. Dated events get their own ids and a shop forgets its last sale. */
export function duplicateEntity(entity: Entity, name: string) {
  const data: Record<string, unknown> = structuredClone(entity.data);
  delete data.lastSale;
  if (Array.isArray(data.dates)) data.dates = data.dates.map(date => ({ ...date, id: newUuid() }));
  return { ...entity, ...newSyncFields(), name, data };
}
