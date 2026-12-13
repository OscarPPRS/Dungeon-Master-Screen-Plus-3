import { describe, expect, it, vi } from "vitest";
import { Entity, type EntityType } from "@dmsp/shared";
import {
  UNPLACED, WORLD, buildTree, canDrop, createMoveQueue, filterTree, matchRange, movedFields, placementFields,
  reconcileOverrides, visibleRows, withPlacementFields, type CampaignTree,
} from "./model.js";

const campaignId = "00000000-0000-4000-8000-000000000000";
let counter = 0;
function make(type: EntityType, name: string, fields: { parentId?: string | null; data?: Record<string, unknown>; tags?: string[] } = {}) {
  counter += 1;
  const id = `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`;
  const now = "2026-01-01T00:00:00.000Z";
  return Entity.parse({
    id, createdAt: now, updatedAt: now, version: 1, deletedAt: null, campaignId, type, name,
    parentId: fields.parentId ?? null, tags: fields.tags ?? [],
    data: { ...(type === "location" ? { kind: "region" } : type === "shop" ? { businessType: "tavern" } : {}), ...fields.data },
  });
}

const names = (tree: CampaignTree, id: string) => tree.nodes.get(id)!.children.map(node => node.entity!.name);

describe("buildTree", () => {
  const region = make("location", "Costa");
  const town = make("location", "Puerto", { parentId: region.id });
  const inn = make("location", "Posada", { parentId: town.id });
  const npc = make("npc", "Capitana", { parentId: inn.id, data: { homeLocationId: town.id } });
  const traveller = make("npc", "Viajero", { parentId: inn.id });
  const sword = make("item", "Espada", { data: { holderId: npc.id } });
  const potion = make("item", "Poción", { parentId: inn.id });
  const shop = make("shop", "Herrería", { parentId: town.id });
  const faction = make("faction", "Gremio", { parentId: town.id });
  const pc = make("pc", "Aria");
  const lost = make("npc", "Perdido", { data: { homeLocationId: "00000000-0000-4000-8000-ffffffffffff" } });
  const tree = buildTree([pc, region, town, inn, npc, traveller, sword, potion, shop, faction, lost]);

  it("hangs places from the world root and entities from their real fields", () => {
    expect(names(tree, WORLD)).toEqual(["Costa"]);
    expect(names(tree, region.id)).toEqual(["Puerto"]);
    // Locations first, then type order (npc, faction, shop), then name.
    expect(names(tree, town.id)).toEqual(["Posada", "Capitana", "Gremio", "Herrería"]);
    expect(names(tree, inn.id)).toEqual(["Viajero", "Poción"]);
    expect(names(tree, npc.id)).toEqual(["Espada"]);
  });

  it("collects entities without a valid place in the unplaced group", () => {
    expect(names(tree, UNPLACED)).toEqual(["Perdido", "Aria"]);
    expect(tree.parents.get(lost.id)).toBe(UNPLACED);
  });

  it("counts every descendant", () => {
    expect(tree.nodes.get(town.id)!.total).toBe(7);
    expect(tree.root.total).toBe(9);
    expect(tree.unplaced.total).toBe(2);
    const held = make("item", "Llave", { data: { holderId: lost.id } });
    const withHeld = buildTree([lost, held]);
    expect(withHeld.nodes.get(lost.id)!.total).toBe(1);
    expect(withHeld.unplaced.total).toBe(2);
  });

  it("cuts a stored hierarchy cycle instead of losing its members", () => {
    const a = make("location", "A");
    const b = make("location", "B", { parentId: a.id });
    const looped = withPlacementFields(a, { parentId: b.id });
    const resident = make("npc", "Residente", { data: { homeLocationId: b.id } });
    const cyclic = buildTree([looped, b, resident]);
    expect(names(cyclic, WORLD)).toEqual(["A"]);
    expect(names(cyclic, looped.id)).toEqual(["B"]);
    expect(names(cyclic, b.id)).toEqual(["Residente"]);
  });

  it("ignores deleted entities and references to them", () => {
    const gone = { ...make("location", "Ruina"), deletedAt: "2026-01-02T00:00:00.000Z" };
    const orphan = make("shop", "Puesto", { parentId: gone.id });
    const result = buildTree([gone, orphan]);
    expect(result.nodes.has(gone.id)).toBe(false);
    expect(names(result, UNPLACED)).toEqual(["Puesto"]);
  });

  describe("canDrop", () => {
    it("prevents a place from going inside itself or a descendant", () => {
      expect(canDrop(tree, region, inn.id)).toEqual({ ok: false, reason: "self" });
      expect(canDrop(tree, region, region.id)).toEqual({ ok: false, reason: "self" });
      expect(canDrop(tree, inn, region.id)).toEqual({ ok: true });
    });

    it("accepts only the holders each type allows", () => {
      expect(canDrop(tree, sword, traveller.id)).toEqual({ ok: true });
      expect(canDrop(tree, sword, pc.id)).toEqual({ ok: true });
      expect(canDrop(tree, traveller, npc.id)).toEqual({ ok: false, reason: "type" });
      expect(canDrop(tree, region, UNPLACED)).toEqual({ ok: false, reason: "type" });
      expect(canDrop(tree, npc, WORLD)).toEqual({ ok: false, reason: "type" });
      expect(canDrop(tree, inn, WORLD)).toEqual({ ok: true });
      expect(canDrop(tree, npc, UNPLACED)).toEqual({ ok: true });
      expect(canDrop(tree, npc, town.id)).toEqual({ ok: false, reason: "same" });
    });
  });

  describe("movedFields", () => {
    it("changes the parent of places and plain entities", () => {
      expect(movedFields(tree, inn, region.id)).toEqual({ parentId: region.id });
      expect(movedFields(tree, inn, WORLD)).toEqual({ parentId: null });
      expect(movedFields(tree, faction, inn.id)).toEqual({ parentId: inn.id });
    });

    it("changes an NPC's home and keeps a different current location", () => {
      expect(movedFields(tree, npc, region.id)).toEqual({ parentId: inn.id, homeLocationId: region.id });
      // Placed by its current location: both move together.
      expect(movedFields(tree, traveller, town.id)).toEqual({ parentId: town.id, homeLocationId: town.id });
      expect(movedFields(tree, traveller, UNPLACED)).toEqual({ parentId: null, homeLocationId: null });
    });

    it("changes an item's holder", () => {
      expect(movedFields(tree, sword, traveller.id)).toEqual({ parentId: null, holderId: traveller.id });
      expect(movedFields(tree, potion, npc.id)).toEqual({ parentId: null, holderId: npc.id });
      expect(movedFields(tree, potion, town.id)).toEqual({ parentId: town.id, holderId: town.id });
    });

    it("clears both homeLocationId/holderId and parentId when moving to UNPLACED and undoes both", () => {
      // Travelling NPC: homeLocationId = town, parentId = inn.
      const npcFields = movedFields(tree, npc, UNPLACED);
      expect(npcFields).toEqual({ parentId: null, homeLocationId: null });
      const unplacedNpc = withPlacementFields(npc, npcFields);
      const afterNpc = buildTree([region, town, inn, unplacedNpc]);
      expect(afterNpc.parents.get(npc.id)).toBe(UNPLACED);
      expect(withPlacementFields(unplacedNpc, placementFields(npc))).toEqual(npc);

      // Item with holderId = npc and distinct parentId = inn.
      const carriedItem = make("item", "Amuleto", { parentId: inn.id, data: { holderId: npc.id } });
      const itemTree = buildTree([region, town, inn, npc, carriedItem]);
      expect(itemTree.parents.get(carriedItem.id)).toBe(npc.id);
      const itemFields = movedFields(itemTree, carriedItem, UNPLACED);
      expect(itemFields).toEqual({ parentId: null, holderId: null });
      const unplacedItem = withPlacementFields(carriedItem, itemFields);
      const afterItem = buildTree([region, town, inn, npc, unplacedItem]);
      expect(afterItem.parents.get(carriedItem.id)).toBe(UNPLACED);
      expect(withPlacementFields(unplacedItem, placementFields(carriedItem))).toEqual(carriedItem);
    });

    it("round-trips through placementFields for undo", () => {
      const moved = withPlacementFields(npc, movedFields(tree, npc, region.id));
      expect(withPlacementFields(moved, placementFields(npc))).toEqual(npc);
    });
  });

  describe("filtering", () => {
    it("keeps the ancestors of matches visible and opens them", () => {
      const result = filterTree(tree, { query: "espada", types: new Set() });
      expect([...result.matches]).toEqual([sword.id]);
      expect([...result.reveal].sort()).toEqual([WORLD, region.id, town.id, npc.id].sort());
      const rows = visibleRows(tree, new Set(), result).map(row => row.node.entity?.name ?? row.node.id);
      expect(rows).toEqual([WORLD, "Costa", "Puerto", "Capitana", "Espada"]);
    });

    it("folds accents and case, and searches tags", () => {
      expect(filterTree(tree, { query: "POCION", types: new Set() }).matches.has(potion.id)).toBe(true);
      expect(matchRange("Poción", "pocion")).toEqual([0, 6]);
      expect(matchRange("Gran Posada", "posa")).toEqual([5, 9]);
    });

    it("filters by type and opens the branches that hold matches", () => {
      const result = filterTree(tree, { query: "", types: new Set(["shop", "pc"]) });
      expect([...result.matches].sort()).toEqual([shop.id, pc.id].sort());
      const rows = visibleRows(tree, new Set(), result);
      expect(rows.map(row => row.node.entity?.name ?? row.node.id)).toEqual([WORLD, "Costa", "Puerto", "Herrería", UNPLACED, "Aria"]);
      expect(rows[2]).toMatchObject({ branch: true, expanded: true, size: 1 });
    });

    it("lists the unplaced group after the world and hides it when empty", () => {
      const rows = visibleRows(tree, new Set([UNPLACED]), filterTree(tree, { query: "", types: new Set() }));
      expect(rows.map(row => row.node.entity?.name ?? row.node.id)).toEqual([WORLD, UNPLACED, "Perdido", "Aria"]);
      expect(rows[0]).toMatchObject({ depth: 0, position: 1, size: 2 });
      expect(visibleRows(buildTree([region]), new Set(), { matches: new Set(), reveal: new Set() })).toHaveLength(1);
    });
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("reconcileOverrides", () => {
  it("drops stale entries once server version catches up or surpasses confirmed version while idle", () => {
    const placeA = make("location", "Puerto");
    const placeB = make("location", "Molino");
    const v1 = make("npc", "Mara", { parentId: placeA.id, data: { homeLocationId: placeA.id } });
    const v2 = { ...withPlacementFields(v1, { parentId: placeB.id, homeLocationId: placeB.id }), version: 2 };
    const v3Server = { ...v2, name: "Mara (editada)", version: 3 };

    // Older server copy keeps the confirmed v2 override.
    const kept = reconcileOverrides([v1], new Map([[v1.id, v2]]), new Map([[v1.id, v2]]), () => false);
    expect(kept.overridesChanged).toBe(false);
    expect(kept.overrides.get(v1.id)).toEqual(v2);
    expect(kept.confirmed.get(v1.id)).toEqual(v2);

    // Server catches up to v2 (or surpasses with v3) while idle -> clears both maps.
    const equal = reconcileOverrides([v2], new Map([[v1.id, v2]]), new Map([[v1.id, v2]]), () => false);
    expect(equal.overridesChanged).toBe(true);
    expect(equal.overrides.has(v1.id)).toBe(false);
    expect(equal.confirmed.has(v1.id)).toBe(false);

    const newer = reconcileOverrides([v3Server], new Map([[v1.id, v2]]), new Map([[v1.id, v2]]), () => false);
    expect(newer.overridesChanged).toBe(true);
    expect(newer.overrides.has(v1.id)).toBe(false);
    expect(newer.confirmed.has(v1.id)).toBe(false);

    // While a save is still pending, keep optimistic state even if server updated.
    const inFlight = reconcileOverrides([v3Server], new Map([[v1.id, v2]]), new Map([[v1.id, v2]]), () => true);
    expect(inFlight.overridesChanged).toBe(false);
    expect(inFlight.overrides.get(v1.id)).toEqual(v2);
    expect(inFlight.confirmed.get(v1.id)).toEqual(v2);

    // Removed from server while idle -> cleaned up.
    const gone = reconcileOverrides([], new Map([[v1.id, v2]]), new Map([[v1.id, v2]]), () => false);
    expect(gone.overridesChanged).toBe(true);
    expect(gone.overrides.size).toBe(0);
    expect(gone.confirmed.size).toBe(0);
  });
});

describe("createMoveQueue", () => {
  it("reconciles stale optimistic state when fresh server data arrives", async () => {
    const placeA = make("location", "Puerto");
    const placeB = make("location", "Molino");
    const placeC = make("location", "Posada");
    const maraV1 = make("npc", "Mara", { parentId: placeA.id, data: { homeLocationId: placeA.id } });
    const maraV2 = { ...withPlacementFields(maraV1, { parentId: placeB.id, homeLocationId: placeB.id }), version: 2 };
    const maraV3 = { ...maraV2, name: "Mara capitana", version: 3 };

    let currentOverrides: ReadonlyMap<string, Entity> = new Map();
    const savedVersions: number[] = [];
    const queue = createMoveQueue({
      save: async entity => {
        savedVersions.push(entity.version);
        return { ...entity, version: entity.version + 1 };
      },
      onOverridesChange: next => { currentOverrides = next; },
      onError: vi.fn(),
    });

    queue.reconcile([placeA, placeB, placeC, maraV1]);
    expect(queue.enqueue(maraV1, { parentId: placeB.id, homeLocationId: placeB.id })).toBe(true);
    await queue.whenIdle(maraV1.id);
    expect(currentOverrides.get(maraV1.id)?.version).toBe(2);
    expect(queue.confirmedOf(maraV1.id)?.version).toBe(2);

    // Server delivers v3 edited elsewhere: overrides and confirmed are cleared so v3 is not overwritten.
    queue.reconcile([placeA, placeB, placeC, maraV3]);
    expect(currentOverrides.has(maraV1.id)).toBe(false);
    expect(queue.confirmedOf(maraV1.id)).toBeUndefined();

    // Next move starts from fresh v3 instead of stale v2.
    queue.enqueue(maraV3, { parentId: placeC.id, homeLocationId: placeC.id });
    await queue.whenIdle(maraV1.id);
    expect(savedVersions).toEqual([1, 3]);
    expect(currentOverrides.get(maraV1.id)?.version).toBe(4);
  });

  it("handles errors without unhandled rejections and only rolls back when no moves remain queued", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on("unhandledRejection", onUnhandled);
    try {
      const placeA = make("location", "Puerto");
      const placeB = make("location", "Molino");
      const placeC = make("location", "Posada");
      const mara = make("npc", "Mara", { parentId: placeA.id, data: { homeLocationId: placeA.id } });

      const first = deferred<Entity>();
      const second = deferred<Entity>();
      const saveCalls: Entity[] = [];
      let currentOverrides: ReadonlyMap<string, Entity> = new Map();
      const errors: unknown[] = [];

      const queue = createMoveQueue({
        save: entity => {
          saveCalls.push(entity);
          return saveCalls.length === 1 ? first.promise : second.promise;
        },
        onOverridesChange: next => { currentOverrides = next; },
        onError: err => { errors.push(err); },
      });

      queue.reconcile([placeA, placeB, placeC, mara]);
      queue.enqueue(mara, { parentId: placeB.id, homeLocationId: placeB.id });
      queue.enqueue(mara, { parentId: placeC.id, homeLocationId: placeC.id });
      expect(queue.pending(mara.id)).toBe(2);
      expect(currentOverrides.get(mara.id)?.parentId).toBe(placeC.id);

      // First move fails while second move is still queued: must NOT clobber optimistic Move 2.
      first.reject(new Error("network blip"));
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(errors).toHaveLength(1);
      expect(queue.pending(mara.id)).toBe(1);
      expect(currentOverrides.get(mara.id)?.parentId).toBe(placeC.id);

      // Second move runs with the last confirmed version (v1) and succeeds.
      expect(saveCalls).toHaveLength(2);
      expect(saveCalls[1]!.version).toBe(1);
      expect(saveCalls[1]!.parentId).toBe(placeC.id);
      second.resolve({ ...saveCalls[1]!, version: 2 });
      await queue.whenIdle(mara.id);

      expect(queue.pending(mara.id)).toBe(0);
      expect(currentOverrides.get(mara.id)?.parentId).toBe(placeC.id);
      expect(currentOverrides.get(mara.id)?.version).toBe(2);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("reverts to last confirmed state when the final queued save fails", async () => {
    const placeA = make("location", "Puerto");
    const placeB = make("location", "Molino");
    const placeC = make("location", "Posada");
    const mara = make("npc", "Mara", { parentId: placeA.id, data: { homeLocationId: placeA.id } });

    let currentOverrides: ReadonlyMap<string, Entity> = new Map();
    const errors: unknown[] = [];
    let attempt = 0;

    const queue = createMoveQueue({
      save: async entity => {
        attempt += 1;
        if (attempt === 1) return { ...entity, version: 2 };
        throw new Error("save failed");
      },
      onOverridesChange: next => { currentOverrides = next; },
      onError: err => { errors.push(err); },
    });

    queue.reconcile([placeA, placeB, placeC, mara]);
    // Move 1 succeeds -> confirmed is v2 at placeB while server list still has v1 at placeA.
    queue.enqueue(mara, { parentId: placeB.id, homeLocationId: placeB.id });
    await queue.whenIdle(mara.id);
    expect(currentOverrides.get(mara.id)?.parentId).toBe(placeB.id);

    // Move 2 fails -> rolls back to confirmed v2 at placeB (not stale v1 at placeA).
    queue.enqueue(currentOverrides.get(mara.id)!, { parentId: placeC.id, homeLocationId: placeC.id });
    await queue.whenIdle(mara.id);
    expect(errors).toHaveLength(1);
    expect(currentOverrides.get(mara.id)?.parentId).toBe(placeB.id);
    expect(currentOverrides.get(mara.id)?.version).toBe(2);
  });

  it("blocks moves while offline without mutating overrides or issuing saves", () => {
    const placeA = make("location", "Puerto");
    const placeB = make("location", "Molino");
    const mara = make("npc", "Mara", { parentId: placeA.id, data: { homeLocationId: placeA.id } });

    const saveSpy = vi.fn();
    const overrideSpy = vi.fn();
    const errorSpy = vi.fn();
    let offline = true;

    const queue = createMoveQueue({
      save: saveSpy,
      onOverridesChange: overrideSpy,
      onError: errorSpy,
      isOffline: () => offline,
    });

    expect(queue.enqueue(mara, { parentId: placeB.id, homeLocationId: placeB.id })).toBe(false);
    expect(saveSpy).not.toHaveBeenCalled();
    expect(overrideSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
    expect(queue.pending(mara.id)).toBe(0);

    // Going back online allows moves again.
    offline = false;
    saveSpy.mockResolvedValueOnce({ ...withPlacementFields(mara, { parentId: placeB.id, homeLocationId: placeB.id }), version: 2 });
    expect(queue.enqueue(mara, { parentId: placeB.id, homeLocationId: placeB.id })).toBe(true);
    expect(overrideSpy).toHaveBeenCalledTimes(1);
  });

  it("ignores late responses from in-flight saves after reset (campaign switch / unmount)", async () => {
    const placeA = make("location", "Puerto");
    const placeB = make("location", "Molino");
    const mara = make("npc", "Mara", { parentId: placeA.id, data: { homeLocationId: placeA.id } });

    const pendingSave = deferred<Entity>();
    let saveStarted = false;
    let currentOverrides: ReadonlyMap<string, Entity> = new Map();
    const onError = vi.fn();

    const queue = createMoveQueue({
      save: () => {
        saveStarted = true;
        return pendingSave.promise;
      },
      onOverridesChange: next => { currentOverrides = next; },
      onError,
    });

    queue.enqueue(mara, { parentId: placeB.id, homeLocationId: placeB.id });
    expect(currentOverrides.has(mara.id)).toBe(true);
    // Let the queued save start so it is actively in flight when reset() runs.
    await Promise.resolve();
    expect(saveStarted).toBe(true);

    queue.reset();
    expect(currentOverrides.size).toBe(0);
    expect(queue.confirmedOf(mara.id)).toBeUndefined();

    pendingSave.reject(new Error("late failure"));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(currentOverrides.size).toBe(0);
    expect(onError).not.toHaveBeenCalled();
  });
});
