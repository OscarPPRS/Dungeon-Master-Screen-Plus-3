import { describe, expect, it } from "vitest";
import {
  Entity, bookRef, extractMentions, formatMention, isAllowedSource, newSyncFields, parseBookRef,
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

describe("book refs and edition filter", () => {
  it("builds and parses refs", () => {
    expect(bookRef("creature", "Goblin Boss", "MM")).toBe("creature/goblin-boss|mm");
    expect(parseBookRef("creature/goblin-boss|mm")).toEqual({ kind: "creature", slug: "goblin-boss", source: "mm" });
  });
  it("keeps 2014 books and drops 2024+", () => {
    expect(isAllowedSource("2014-08-19")).toBe(true); // PHB
    expect(isAllowedSource("2024-09-17")).toBe(false); // XPHB
    expect(isAllowedSource(undefined)).toBe(false);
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
});
