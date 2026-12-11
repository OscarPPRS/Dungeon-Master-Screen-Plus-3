import { describe, expect, it } from "vitest";
import { Entity, type EntityType } from "@dmsp/shared";
import {
  UNPLACED, WORLD, buildTree, canDrop, filterTree, matchRange, movedFields, placementFields, visibleRows,
  withPlacementFields, type CampaignTree,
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
