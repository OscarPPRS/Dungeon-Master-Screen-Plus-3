import { ENTITY_DATA, ENTITY_TYPES } from "@dmsp/shared";
import { describe, expect, it } from "vitest";
import { dataFields, defaultData, fromForm, isDraftDirty, nameCandidates, newEntity, priceParts, toForm } from "./entityForm.js";

describe("entity form mapping", () => {
  it.each(ENTITY_TYPES)("round-trips the default %s data", type => {
    const data = defaultData(type);
    expect(fromForm(dataFields[type], toForm(dataFields[type], data))).toEqual(data);
  });

  it("keeps explicit empty zone overrides distinct from inherited values", () => {
    const data = ENTITY_DATA.location.parse({ kind: "room", zone: { tone: [], dominantFactionId: null } });
    const form = toForm(dataFields.location, data);
    expect(form.zone).toEqual({ tone: "", dominantFactionId: null });
    expect(fromForm(dataFields.location, form)).toEqual(data);
  });

  it("round-trips zero-price inventory rows and unlimited quantity", () => {
    const data = ENTITY_DATA.shop.parse({
      businessType: "armory", inventory: [{
        name: "Dagger", ref: "item/dagger|phb", priceCp: 0, quantity: null, hiddenDc: 20,
      }],
    });
    expect(fromForm(dataFields.shop, toForm(dataFields.shop, data))).toEqual(data);
  });

  it("round-trips PC passives, skills, and languages", () => {
    const data = ENTITY_DATA.pc.parse({
      level: 2, passives: { perception: 12, insight: 0 }, skills: ["Animal Handling", "Investigation"], languages: ["Common"],
    });
    expect(fromForm(dataFields.pc, toForm(dataFields.pc, data))).toEqual(data);
  });

  it("round-trips nested 5e.tools stat block JSON", () => {
    const data = ENTITY_DATA.monster.parse({ statblock: { name: "Goblin", ac: [15], hp: { average: 7 } } });
    expect(fromForm(dataFields.monster, toForm(dataFields.monster, data))).toEqual(data);
    expect(() => fromForm(dataFields.monster, { statblock: "{" })).toThrow(SyntaxError);
  });
});

describe("entry draft changes", () => {
  it("detects shared, type-specific and image changes while ignoring defaults", () => {
    const initial = newEntity("campaign", "location");
    const parented = { ...initial, parentId: "place" };
    const draft = { ...parented, name: "Old bridge" };
    expect(isDraftDirty(parented, parented, "location", "", { npc: toForm(dataFields.npc, defaultData("npc")) }, false)).toBe(false);
    expect(isDraftDirty(parented, draft, "location", "", {}, false)).toBe(true);
    expect(isDraftDirty(parented, parented, "npc", "", {}, false)).toBe(true);
    expect(isDraftDirty(parented, parented, "location", "", {}, true)).toBe(true);
    expect(isDraftDirty(parented, parented, "location", "", { npc: { profession: "Smith" } }, false)).toBe(true);
  });
});

describe("stock pricing", () => {
  it.each([
    [null, null, "cp"], [0, 0, "cp"], [23, 23, "cp"], [250, 25, "sp"], [2500, 25, "gp"],
  ])("formats %s copper in the largest whole unit", (copper, amount, unit) => {
    expect(priceParts(copper)).toEqual({ amount, unit });
  });
});

describe("name candidates", () => {
  it("offers distinct unused names without marking any", () => {
    const culture = { lists: { scouts: ["Ari", "Rin", "Fen", "Ari", "Lio"] }, used: ["Rin"] };
    const names = nameCandidates(culture, "scouts", 5, () => 0);
    expect(names).toEqual(["Ari", "Fen", "Lio"]);
    expect(culture.used).toEqual(["Rin"]);
    expect(nameCandidates(culture, "scouts", 2)).toHaveLength(2);
    expect(nameCandidates(culture, "missing")).toEqual([]);
  });
});
