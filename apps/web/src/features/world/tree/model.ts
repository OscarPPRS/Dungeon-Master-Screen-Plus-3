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
  /** Set only by the batch "Add tag" action; saved through the same queue as moves. */
  tags?: string[];
}

export function placementFields(entity: Entity): PlacementFields {
  if (entity.type === "npc") return { parentId: entity.parentId, homeLocationId: entity.data.homeLocationId };
  if (entity.type === "item") return { parentId: entity.parentId, holderId: entity.data.holderId };
  return { parentId: entity.parentId };
}

export function withPlacementFields(base: Entity, fields: PlacementFields): Entity {
  const entity = fields.tags ? { ...base, tags: fields.tags } : base;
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
 * Moving to UNPLACED clears both the primary placement field and `parentId` so `placementOf` does not fall back.
 */
export function movedFields(tree: CampaignTree, entity: Entity, target: string): PlacementFields {
  const destination = target === WORLD || target === UNPLACED ? null : target;
  const field = placementField(entity.type);
  if (field === "parentId") return { parentId: destination };
  if (destination === null) {
    return field === "homeLocationId" ? { parentId: null, homeLocationId: null } : { parentId: null, holderId: null };
  }
  const previous = tree.parents.get(entity.id);
  const destinationIsPlace = tree.nodes.get(destination)?.entity?.type === "location";
  const parentId = entity.parentId !== null && entity.parentId === previous ? (destinationIsPlace ? destination : null) : entity.parentId;
  return field === "homeLocationId" ? { parentId, homeLocationId: destination } : { parentId, holderId: destination };
}

/**
 * Drops optimistic and confirmed entries once `server` has caught up to (or surpassed) the last confirmed
 * version and no save is in flight for that entity, or when the entity is no longer in `server` while idle.
 */
export function reconcileOverrides(
  server: readonly Entity[],
  overrides: ReadonlyMap<string, Entity>,
  confirmed: ReadonlyMap<string, Entity>,
  isPending: (id: string) => boolean,
): { overrides: Map<string, Entity>; confirmed: Map<string, Entity>; overridesChanged: boolean } {
  const byId = new Map(server.map(entity => [entity.id, entity]));
  const nextOverrides = new Map(overrides);
  const nextConfirmed = new Map(confirmed);
  let overridesChanged = false;
  for (const id of new Set([...overrides.keys(), ...confirmed.keys()])) {
    if (isPending(id)) continue;
    const fresh = byId.get(id);
    const confirmedVersion = confirmed.get(id)?.version ?? overrides.get(id)?.version;
    if (!fresh || (confirmedVersion !== undefined && fresh.version >= confirmedVersion)) {
      if (nextOverrides.delete(id)) overridesChanged = true;
      nextConfirmed.delete(id);
    }
  }
  return { overrides: nextOverrides, confirmed: nextConfirmed, overridesChanged };
}

export interface MoveQueueOptions {
  save: (entity: Entity) => Promise<Entity>;
  onOverridesChange: (overrides: ReadonlyMap<string, Entity>) => void;
  onError: (error: unknown) => void;
  isOffline?: () => boolean;
}

export interface MoveQueue {
  /** Optimistically applies `fields` and queues a serialized server save. Returns `false` when offline. */
  enqueue: (entity: Entity, fields: PlacementFields) => boolean;
  /** Reconciles stale optimistic/confirmed entries against fresh server data. */
  reconcile: (server: readonly Entity[]) => void;
  /** Clears all queued/optimistic state (e.g. on campaign switch or unmount). */
  reset: (silent?: boolean) => void;
  /** Number of in-flight or queued saves for `id`. */
  pending: (id: string) => number;
  /** Resolves once queued saves for `id` (or all entities) have settled, without rejecting. */
  whenIdle: (id?: string) => Promise<void>;
  /** Latest server-confirmed snapshot tracked for `id`, if any. */
  confirmedOf: (id: string) => Entity | undefined;
}

/**
 * Per-entity serialized save queue with optimistic overrides, safe rollback and server reconciliation.
 * Never leaves an unhandled Promise rejection on the queue chain.
 */
export function createMoveQueue(options: MoveQueueOptions): MoveQueue {
  let overrides = new Map<string, Entity>();
  let confirmed = new Map<string, Entity>();
  const queues = new Map<string, { chain: Promise<void>; pending: number }>();
  const serverById = new Map<string, Entity>();
  let generation = 0;

  const emit = () => options.onOverridesChange(new Map(overrides));

  function settle(id: string, latest: Entity) {
    const fresh = serverById.get(id);
    if (fresh && fresh.version >= latest.version) {
      overrides.delete(id);
      confirmed.delete(id);
    } else {
      overrides.set(id, latest);
    }
    emit();
  }

  function enqueue(entity: Entity, fields: PlacementFields): boolean {
    if (options.isOffline?.()) return false;
    const id = entity.id;
    const gen = generation;
    if (!confirmed.has(id)) confirmed.set(id, entity);
    overrides.set(id, withPlacementFields(entity, fields));
    emit();

    const queue = queues.get(id) ?? { chain: Promise.resolve(), pending: 0 };
    queue.pending += 1;
    queues.set(id, queue);

    const run = queue.chain.then(async () => {
      if (gen !== generation) return;
      try {
        const base = confirmed.get(id) ?? entity;
        const saved = await options.save(withPlacementFields(base, fields));
        if (gen !== generation) return;
        confirmed.set(id, saved);
        queue.pending -= 1;
        if (queue.pending === 0) {
          queues.delete(id);
          settle(id, saved);
        }
      } catch (error) {
        if (gen !== generation) return;
        queue.pending -= 1;
        if (queue.pending === 0) {
          queues.delete(id);
          const fallback = confirmed.get(id);
          if (fallback) settle(id, fallback);
          else if (overrides.delete(id)) emit();
        }
        options.onError(error);
      }
    }).catch(() => undefined);
    queue.chain = run;
    return true;
  }

  function reconcile(server: readonly Entity[]) {
    serverById.clear();
    for (const entity of server) serverById.set(entity.id, entity);
    const next = reconcileOverrides(server, overrides, confirmed, id => (queues.get(id)?.pending ?? 0) > 0);
    confirmed = next.confirmed;
    if (next.overridesChanged) {
      overrides = next.overrides;
      emit();
    }
  }

  function reset(silent = false) {
    generation += 1;
    const hadOverrides = overrides.size > 0;
    overrides.clear();
    confirmed.clear();
    queues.clear();
    serverById.clear();
    if (!silent && hadOverrides) emit();
  }

  function pending(id: string) {
    return queues.get(id)?.pending ?? 0;
  }

  async function whenIdle(id?: string) {
    if (id !== undefined) {
      await queues.get(id)?.chain;
      return;
    }
    await Promise.all([...queues.values()].map(queue => queue.chain));
  }

  return {
    enqueue,
    reconcile,
    reset,
    pending,
    whenIdle,
    confirmedOf: id => confirmed.get(id),
  };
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
