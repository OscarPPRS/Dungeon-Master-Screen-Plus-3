import { describe, expect, it, vi } from "vitest";
import {
  Entity, SyncFields, bookRef, extractCombatLinks, extractMentions, formatCombatLink, formatMention, mentionLabels, mentionedEntityIds, isAllowedSource, newSyncFields, newUuid, parseBookRef,
  splitMentions,
  resolveZoneProfile,
} from "./index.js";

describe("zone profile inheritance", () => {
  it("inner levels override outer ones and tables accumulate innermost first", () => {
    const t1 = crypto.randomUUID(), t2 = crypto.randomUUID();
    const p = resolveZoneProfile([
      { biome: "coastal", danger: "frontier", tableIds: [t1] }, // region
      { wealth: "poor", civilization: "hamlet", tableIds: [t2] }, // village
    ]);
    expect(p).toMatchObject({ biome: "coastal", danger: "frontier", wealth: "poor", civilization: "hamlet" });
    expect(p.tableIds).toEqual([t2, t1]);
  });
});

describe("mentions", () => {
  it("round-trips entity and book mentions", () => {
    const id = crypto.randomUUID();
    const body = `Run by ${formatMention("Legiel", { kind: "entity", id })}; sells a ${formatMention("Dagger", { kind: "book", ref: "item/dagger|phb" })}.`;
    expect(extractMentions(body)).toEqual([
      { label: "Legiel", target: { kind: "entity", id } },
      { label: "Dagger", target: { kind: "book", ref: "item/dagger|phb" } },
    ]);
  });
});

describe("mention edge cases", () => {
  const id = "0b7cfe0e-7d3c-4c39-9e9f-2b1f3c1d2e4f";
  it("does not read a label across lines", () => {
    expect(extractMentions(`See @[draft\n\nTalk to @[Quillwen](entity:${id})`)).toEqual([{ label: "Quillwen", target: { kind: "entity", id } }]);
  });
  it("lower-cases entity ids", () => {
    expect(mentionedEntityIds(`@[Quillwen](entity:${id.toUpperCase()})`)).toEqual([id]);
  });
  it("always writes a mention that can be read back", () => {
    const target = { kind: "entity" as const, id };
    expect(extractMentions(formatMention("[]", target))).toEqual([{ label: id, target }]);
    expect(extractMentions(formatMention("Two\r\nlines\\", target))).toEqual([{ label: "Twolines", target }]);
  });
  it("splits a body into text and mentions", () => {
    const body = `Ask @[Quillwen](entity:${id}) about @[Dagger](5e:item/dagger|phb)`;
    expect(splitMentions(body).map(part => typeof part === "string" ? part : part.label)).toEqual(["Ask ", "Quillwen", " about ", "Dagger"]);
    expect(mentionLabels(body)).toBe("Ask Quillwen about Dagger");
  });
});

describe("combat links", () => {
  it("round-trips combat links that are not mentions", () => {
    const id = crypto.randomUUID();
    const body = `Then ${formatCombatLink("Ambush [at] the ford", id)}.`;
    expect(body).toContain(`@[Ambush at the ford](combat:${id})`);
    expect(extractCombatLinks(body)).toEqual([{ label: "Ambush at the ford", combatId: id, index: 5 }]);
    expect(extractMentions(body)).toEqual([]);
  });
  it("lists mentioned entities once, in order", () => {
    const a = crypto.randomUUID(), b = crypto.randomUUID();
    const body = `${formatMention("A", { kind: "entity", id: a })} ${formatMention("Fire", { kind: "book", ref: "spell/fire-bolt|phb" })} ` +
      `${formatMention("B", { kind: "entity", id: b })} ${formatMention("A again", { kind: "entity", id: a })}`;
    expect(mentionedEntityIds(body)).toEqual([a, b]);
  });
});

describe("book refs and edition filter", () => {
  it("builds and parses refs", () => {
    expect(bookRef("creature", "Goblin Boss", "MM")).toBe("creature/goblin-boss|mm");
    expect(parseBookRef("creature/goblin-boss|mm")).toEqual({ kind: "creature", slug: "goblin-boss", source: "mm" });
  });
  it("keeps 2014 books and drops 2024+", () => {
    expect(isAllowedSource("2014-08-19")).toBe(true); // PHB
    expect(isAllowedSource("2024-09-17")).toBe(false); // XPHB
    expect(isAllowedSource(undefined)).toBe(false);
    expect(isAllowedSource("")).toBe(false);
    expect(isAllowedSource("2014")).toBe(false);
  });
});

describe("entity schema", () => {
  it("parses a location with defaults", () => {
    const e = Entity.parse({
      ...newSyncFields(), campaignId: crypto.randomUUID(), type: "location", name: "Dorley",
      data: { kind: "settlement" },
    });
    expect(e.type === "location" && e.data.zone).toEqual({});
  });
  it("keeps NPC and monster spells and defaults them for older records", () => {
    const base = { ...newSyncFields(), campaignId: crypto.randomUUID(), name: "Mage" };
    const npc = Entity.parse({ ...base, type: "npc", data: { spells: ["spell/fire-bolt|phb"] } });
    expect(npc.type === "npc" && npc.data.spells).toEqual(["spell/fire-bolt|phb"]);
    const old = Entity.parse({ ...base, type: "npc", data: {} });
    expect(old.type === "npc" && old.data.spells).toEqual([]);
    const monster = Entity.parse({ ...base, type: "monster", data: { spells: ["spell/fire-bolt|phb"] } });
    expect(monster.type === "monster" && monster.data.spells).toEqual(["spell/fire-bolt|phb"]);
  });
});

describe("newUuid", () => {
  const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  it("returns a valid UUIDv4 using crypto.randomUUID when available", () => {
    const id = newUuid();
    expect(id).toMatch(UUID_V4);
    expect(SyncFields.shape.id.parse(id)).toBe(id);
  });

  it("falls back to crypto.getRandomValues when crypto.randomUUID is unavailable", () => {
    const realCrypto = globalThis.crypto;
    vi.stubGlobal("crypto", {
      getRandomValues: (arr: Uint8Array) => realCrypto.getRandomValues(arr),
    });
    try {
      const ids = Array.from({ length: 5 }, () => newUuid());
      for (const id of ids) {
        expect(id).toMatch(UUID_V4);
        expect(SyncFields.shape.id.parse(id)).toBe(id);
      }
      expect(new Set(ids).size).toBe(5);
      expect(newSyncFields().id).toMatch(UUID_V4);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
