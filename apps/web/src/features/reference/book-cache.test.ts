import { expect, it } from "vitest";
import type { BookRecord } from "@dmsp/shared";
import type { CampaignSyncState } from "../../sync/index.js";
import { creatureReferences, linkedBookReferences, searchCachedBook, selectBookRecords } from "./book-cache.js";

const prone: BookRecord = {
  ref: "condition/prone|phb", kind: "condition", name: "Prone", source: "PHB", page: null,
  srd: true, facets: {}, raw: { entries: ["You are prone."] },
};
const goblin: BookRecord = {
  ...prone, ref: "creature/goblin|mm", kind: "creature", name: "Goblin", source: "MM",
};

it("collects unique creature links from live roster and session prep records", () => {
  const fields = { id: "fake", createdAt: "", updatedAt: "", version: 0, deletedAt: null };
  const snapshot: CampaignSyncState = { pending: [], records: {
    combat: { table: "combats", record: { ...fields, combatants: [{ ref: goblin.ref }] } },
    notes: { table: "sessions", record: { ...fields, prep: {
      opposition: "@[Goblin](5e:creature/goblin|mm), {@creature Wolf|MM}, and {@creature Bandit}.",
    } } },
    deleted: { table: "combats", record: { ...fields, deletedAt: "yesterday", combatants: [{ ref: "creature/orc|mm" }] } },
  } };
  const { refs, names } = creatureReferences(snapshot);
  expect([...refs]).toEqual([goblin.ref, "creature/wolf|mm"]);
  expect([...names]).toEqual(["Bandit"]);
});

it("prioritizes requested records, skips oversize records, and deduplicates within the budget", () => {
  const oversized = { ...goblin, raw: "x".repeat(4_000) };
  expect(selectBookRecords([oversized, prone, prone, goblin], 250)).toEqual([prone]);
  expect(selectBookRecords([goblin, prone], 1_000, 1)).toEqual([goblin]);
});

it("searches only saved records and returns the Spanish alias as a hint", () => {
  const params = new URLSearchParams({ q: "DERRIBADO", kind: "condition" });
  expect(searchCachedBook([goblin, prone], params)).toMatchObject({
    items: [{ ref: prone.ref, alias: "Derribado" }], hasMore: false,
  });
  expect(searchCachedBook([goblin], params)).toEqual({ items: [], hasMore: false });
});

it("finds a standalone quick rule when a chapter heading is unavailable", () => {
  const falling: BookRecord = {
    ...prone, ref: "rule/falling|xge", name: "Falling", kind: "rule", source: "XGE",
  };
  expect(searchCachedBook([falling], new URLSearchParams({ q: "caida" }))).toMatchObject({
    items: [{ ref: falling.ref, alias: "Caída" }], hasMore: false,
  });
});

it("collects linked book entries of any kind from notes, NPC stats and spells", () => {
  const fields = { id: "fake", createdAt: "", updatedAt: "", version: 0, deletedAt: null };
  const snapshot: CampaignSyncState = { pending: [], records: {
    notes: { table: "sessions", record: { ...fields, prep: { scenes: "Cast @[Fire Bolt](5e:spell/fire-bolt|phb) at @[Ann](entity:x)." },
      log: [{ text: "@[Prone](5e:condition/prone|phb)" }] } },
    npc: { table: "entities", record: { ...fields, type: "npc", body: "Carries @[Dagger](5e:item/dagger|phb)",
      data: { statsRef: "creature/goblin|mm", spells: ["spell/light|phb"] } } },
    own: { table: "entities", record: { ...fields, type: "npc", data: { statsRef: "entity:abc", spells: [] } } },
    gone: { table: "entities", record: { ...fields, deletedAt: "x", data: { spells: ["spell/wish|phb"] } } },
  } };
  expect([...linkedBookReferences(snapshot)].sort()).toEqual([
    "condition/prone|phb", "creature/goblin|mm", "item/dagger|phb", "spell/fire-bolt|phb", "spell/light|phb",
  ]);
});
