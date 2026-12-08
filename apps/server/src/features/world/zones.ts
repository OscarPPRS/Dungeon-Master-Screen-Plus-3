import { resolveZoneProfile, type Entity } from "@dmsp/shared";
import { invalid } from "./repository.js";

type GetEntity = (id: string) => Entity | undefined;

export function ancestry(entity: Entity, getEntity: GetEntity, validatingParent = false): Entity[] {
  const chain: Entity[] = [];
  const visited = new Set([entity.id]);
  let parentId = entity.parentId;
  while (parentId) {
    if (visited.has(parentId)) invalid("parentId creates a hierarchy cycle");
    visited.add(parentId);
    const parent = getEntity(parentId);
    if (!parent || parent.campaignId !== entity.campaignId) {
      if (validatingParent) invalid("parentId must reference a location in the same campaign");
      break;
    }
    if (validatingParent && chain.length === 0 && (parent.deletedAt !== null || parent.type !== "location")) {
      invalid("parentId must reference an active location in the same campaign");
    }
    chain.push(parent);
    parentId = parent.parentId;
  }
  return chain.filter((parent) => parent.deletedAt === null);
}

export function effectiveZone(entity: Entity, getEntity: GetEntity) {
  const chain = [...ancestry(entity, getEntity).reverse(), entity];
  return resolveZoneProfile(chain.map(place => place.type === "location" ? place.data.zone : undefined));
}
