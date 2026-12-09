import { describe, expect, it } from "vitest";
import { referenceAliases } from "./aliases.js";

describe("Castellano reference aliases", () => {
  it.each([
    ["agarrado", "Grappled", "condition"],
    ["APRESADO", "Restrained", "condition"],
    ["derribado", "Prone", "condition"],
    [" bola   de fuego ", "Fireball", "spell"],
    ["trasgo/goblin", "Goblin", "creature"],
    ["eMPIeza", undefined, undefined],
  ])("maps %s to the corresponding book record", (query, name, kind) => {
    const [alias] = referenceAliases(query);
    expect(alias?.english).toBe(name);
    expect(alias?.kind).toBe(kind);
  });

  it("uses accents only for display and honors the selected kind", () => {
    expect(referenceAliases("vision y luz", ["section"])[0]).toMatchObject({
      spanish: "Visi\u00f3n y luz", heading: "Vision and Light",
    });
    expect(referenceAliases("cobertura", ["creature"])).toHaveLength(0);
  });
});
