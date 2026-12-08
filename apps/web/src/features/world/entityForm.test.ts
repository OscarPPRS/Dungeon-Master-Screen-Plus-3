import { ENTITY_DATA, ENTITY_TYPES } from "@dmsp/shared";
import { describe, expect, it } from "vitest";
import { dataFields, defaultData, fromForm, toForm } from "./entityForm.js";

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
