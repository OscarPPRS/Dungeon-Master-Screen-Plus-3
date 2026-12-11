/**
 * Campaign tree model: pure functions, no React. The tree is not a hierarchy of its own: every edge is a real
 * entity field, and moving a node rewrites that field.
 *
 *   location                                → parentId (another location)
 *   npc                                     → data.homeLocationId (a location), else parentId (current location)
 *   item                                    → data.holderId (NPC, PC or location), else parentId (current location)
 *   shop, faction (seat), monster, threat,
 *   pc, document                            → parentId (current location)
 *
 * Entities with no valid place go into the "unplaced" group; top-level locations hang from the "world" root.
 */
import type { Entity, EntityType } from "@dmsp/shared";

export const WORLD = "world";
export const UNPLACED = "unplaced";

export const treeTypeOrder: EntityType[] = ["location", "npc", "faction", "shop", "item", "monster", "threat", "pc", "document"];

export type PlacementField = "parentId" | "homeLocationId" | "holderId";

export interface TreeNode {
  id: string;
  entity?: Entity;
  children: TreeNode[];
  /** Number of entities below this node at any depth. */
  total: number;
}

export interface CampaignTree {
  root: TreeNode;
  unplaced: TreeNode;
  nodes: Map<string, TreeNode>;
  /** Tree parent of every node id; the root has none. */
  parents: Map<string, string>;
}

type Lookup = ReadonlyMap<string, Entity>;

const isActive = (entity: Entity | undefined): entity is Entity => !!entity && entity.deletedAt === null;

/** Entity types a given entity can be placed under. Empty: only the root or the unplaced group. */
export function holderTypes(type: EntityType): EntityType[] {
  return type === "item" ? ["location", "npc", "pc"] : ["location"];
}

/** The field a move of this entity rewrites. */
export function placementField(type: EntityType): PlacementField {
  return type === "npc" ? "homeLocationId" : type === "item" ? "holderId" : "parentId";
}

function validHolder(entity: Entity, id: string | null | undefined, byId: Lookup) {
  const holder = id ? byId.get(id) : undefined;
  return isActive(holder) && holder.id !== entity.id && holder.campaignId === entity.campaignId &&
    holderTypes(entity.type).includes(holder.type) ? holder.id : null;
}

/** Where an entity hangs in the tree, reading the real fields with their fallbacks. */
export function placementOf(entity: Entity, byId: Lookup): string | null {
  const primary = entity.type === "npc" ? entity.data.homeLocationId : entity.type === "item" ? entity.data.holderId : null;
  const main = primary ? validHolder(entity, primary, byId) : null;
  if (main) return main;
  const parent = entity.parentId ? byId.get(entity.parentId) : undefined;
  return isActive(parent) && parent.type === "location" && parent.id !== entity.id ? parent.id : null;
}

const byName = (a: TreeNode, b: TreeNode) =>
  treeTypeOrder.indexOf(a.entity!.type) - treeTypeOrder.indexOf(b.entity!.type) ||
  a.entity!.name.localeCompare(b.entity!.name) || a.id.localeCompare(b.id);

/**
 * Builds the tree. Broken references fall back as in `placementOf`; a hierarchy cycle stored in the data is cut
 * at its alphabetically first member, which then shows at the top level (locations) or in the unplaced group.
 */
export function buildTree(entities: readonly Entity[]): CampaignTree {
  const active = entities.filter(isActive);
  const byId = new Map(active.map(entity => [entity.id, entity]));
  const root: TreeNode = { id: WORLD, children: [], total: 0 };
  const unplaced: TreeNode = { id: UNPLACED, children: [], total: 0 };
  const nodes = new Map<string, TreeNode>([[WORLD, root], [UNPLACED, unplaced]]);
  const placement = new Map<string, string | null>();
  for (const entity of active) {
    nodes.set(entity.id, { id: entity.id, entity, children: [], total: 0 });
    placement.set(entity.id, placementOf(entity, byId));
  }

  const parents = new Map<string, string>();
  const attached = new Set<string>([WORLD, UNPLACED]);
  const childrenOf = new Map<string | null, Entity[]>();
  for (const entity of active) {
    const parent = placement.get(entity.id) ?? null;
    childrenOf.set(parent, [...childrenOf.get(parent) ?? [], entity]);
  }
  function attach(entity: Entity, parent: TreeNode) {
    const stack: [Entity, TreeNode][] = [[entity, parent]];
    while (stack.length) {
      const [current, holder] = stack.pop()!;
      if (attached.has(current.id)) continue;
      attached.add(current.id);
      const node = nodes.get(current.id)!;
      holder.children.push(node);
      parents.set(current.id, holder.id);
      for (const child of childrenOf.get(current.id) ?? []) stack.push([child, node]);
    }
  }
  const top = (entity: Entity) => entity.type === "location" ? root : unplaced;
  for (const entity of childrenOf.get(null) ?? []) attach(entity, top(entity));
  // Whatever is still detached sits on a cycle (or below one): cut it at a stable point.
  const detached = active.filter(entity => !attached.has(entity.id))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  for (const entity of detached) {
    if (attached.has(entity.id)) continue;
    placement.set(entity.id, null);
    attach(entity, top(entity));
  }

  function sort(node: TreeNode): number {
    node.children.sort(byName);
    node.total = node.children.reduce((sum, child) => sum + 1 + sort(child), 0);
    return node.total;
  }
  sort(root);
  sort(unplaced);
  return { root, unplaced, nodes, parents };
}

/** Ids from a node up to the root, excluding the node itself. */
export function ancestorsOf(tree: CampaignTree, id: string): string[] {
  const chain: string[] = [];
  for (let parent = tree.parents.get(id); parent; parent = tree.parents.get(parent)) chain.push(parent);
  return chain;
}

export type DropCheck = { ok: true } | { ok: false; reason: "same" | "self" | "type" };

/** Whether `entity` can move under `target` (an entity id, WORLD or UNPLACED). */
export function canDrop(tree: CampaignTree, entity: Entity, target: string): DropCheck {
  if (target === entity.id || ancestorsOf(tree, target).includes(entity.id)) return { ok: false, reason: "self" };
  if (tree.parents.get(entity.id) === target) return { ok: false, reason: "same" };
  if (target === WORLD) return entity.type === "location" ? { ok: true } : { ok: false, reason: "type" };
  if (target === UNPLACED) return entity.type === "location" ? { ok: false, reason: "type" } : { ok: true };
  const holder = tree.nodes.get(target)?.entity;
  return holder && holderTypes(entity.type).includes(holder.type) ? { ok: true } : { ok: false, reason: "type" };
}

/** The placement fields of an entity, to restore them later (undo, rollback). */
export interface PlacementFields {
  parentId: string | null;
  homeLocationId?: string | null;
  holderId?: string | null;
}

export function placementFields(entity: Entity): PlacementFields {
  if (entity.type === "npc") return { parentId: entity.parentId, homeLocationId: entity.data.homeLocationId };
  if (entity.type === "item") return { parentId: entity.parentId, holderId: entity.data.holderId };
  return { parentId: entity.parentId };
}

export function withPlacementFields(entity: Entity, fields: PlacementFields): Entity {
  if (entity.type === "npc") {
    return { ...entity, parentId: fields.parentId, data: { ...entity.data, homeLocationId: fields.homeLocationId ?? null } };
  }
  if (entity.type === "item") {
    return { ...entity, parentId: fields.parentId, data: { ...entity.data, holderId: fields.holderId ?? null } };
  }
  return { ...entity, parentId: fields.parentId };
}

/**
 * The fields after moving `entity` under `target`. NPCs change their home and items their holder; the current
 * location (parentId) follows only when it pointed at the same place as before, so a travelling NPC keeps it.
 */
export function movedFields(tree: CampaignTree, entity: Entity, target: string): PlacementFields {
  const destination = target === WORLD || target === UNPLACED ? null : target;
  const field = placementField(entity.type);
  if (field === "parentId") return { parentId: destination };
  const previous = tree.parents.get(entity.id);
  const destinationIsPlace = destination !== null && tree.nodes.get(destination)?.entity?.type === "location";
  const parentId = entity.parentId !== null && entity.parentId === previous ? (destinationIsPlace ? destination : null) : entity.parentId;
  return field === "homeLocationId" ? { parentId, homeLocationId: destination } : { parentId, holderId: destination };
}

/** Lower case without diacritics, so "posada" finds "Posadá" and "POSADA". */
export function fold(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** [start, end) of the first match of a folded query in a name (same length after folding for Latin text). */
export function matchRange(name: string, query: string): [number, number] | null {
  if (!query) return null;
  const folded = fold(name);
  const index = folded.indexOf(query);
  if (index < 0) return null;
  return folded.length === name.length ? [index, index + query.length] : [0, name.length];
}

export interface TreeFilter {
  query: string;
  types: ReadonlySet<EntityType>;
}

export interface FilterResult {
  /** Nodes to show: matches and their ancestors. Undefined when nothing is filtered. */
  visible?: Set<string>;
  matches: Set<string>;
  /** Ancestors that must open to reveal the matches. */
  reveal: Set<string>;
}

export function filterTree(tree: CampaignTree, { query, types }: TreeFilter): FilterResult {
  const folded = fold(query.trim());
  const allTypes = types.size === 0 || types.size === treeTypeOrder.length;
  if (!folded && allTypes) return { matches: new Set(), reveal: new Set() };
  const matches = new Set<string>();
  const visible = new Set<string>([WORLD, UNPLACED]);
  const reveal = new Set<string>();
  for (const node of tree.nodes.values()) {
    const entity = node.entity;
    if (!entity || (!allTypes && !types.has(entity.type))) continue;
    if (folded && !fold(entity.name).includes(folded) && !entity.tags.some(tag => fold(tag).includes(folded))) continue;
    matches.add(node.id);
    visible.add(node.id);
    for (const ancestor of ancestorsOf(tree, node.id)) {
      visible.add(ancestor);
      reveal.add(ancestor);
    }
  }
  return { visible, matches, reveal };
}

export interface TreeRow {
  node: TreeNode;
  depth: number;
  /** Position among visible siblings, 1-based, and their count (aria-posinset / aria-setsize). */
  position: number;
  size: number;
  /** Whether the node has visible children. */
  branch: boolean;
  expanded: boolean;
}

/** Flattens the visible part of the tree in display order: world root, its places, then the unplaced group. */
export function visibleRows(tree: CampaignTree, expanded: ReadonlySet<string>, filter: FilterResult): TreeRow[] {
  const rows: TreeRow[] = [];
  const shown = (node: TreeNode) => !filter.visible || filter.visible.has(node.id);
  function walk(node: TreeNode, depth: number, position: number, size: number) {
    const children = node.children.filter(shown);
    const open = children.length > 0 && (expanded.has(node.id) || filter.reveal.has(node.id));
    rows.push({ node, depth, position, size, branch: children.length > 0, expanded: open });
    if (open) children.forEach((child, index) => walk(child, depth + 1, index + 1, children.length));
  }
  const tops = [tree.root, tree.unplaced].filter(node => node === tree.root || node.children.some(shown));
  tops.forEach((node, index) => walk(node, 0, index + 1, tops.length));
  return rows;
}
