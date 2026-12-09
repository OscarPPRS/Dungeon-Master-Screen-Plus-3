import { describe, expect, it } from "vitest";
import { encounterDifficulty, isEncounterCreature } from "./encounters.js";

describe("2014 encounter difficulty", () => {
  it("warns when three CR 2 creatures exceed five level 3 PCs' deadly threshold", () => {
    expect(encounterDifficulty([{ cr: 2, count: 3 }], [3, 3, 3, 3, 3]))
      .toEqual({ adjustedXp: 2700, difficulty: "deadly" });
  });

  it("adds individual thresholds and adjusts the multiplier for party size", () => {
    expect(encounterDifficulty([{ cr: 1, count: 1 }], [1, 2]))
      .toEqual({ adjustedXp: 300, difficulty: "deadly" });
    expect(encounterDifficulty([{ cr: 1, count: 1 }], [1, 1, 1, 1, 1, 1]))
      .toEqual({ adjustedXp: 100, difficulty: "trivial" });
  });

  it("excludes level-banded adventure variants and flagged adventure NPCs", () => {
    expect(isEncounterCreature("Sample Adventurer (Levels 1-4)")).toBe(false);
    expect(isEncounterCreature("Sample Adventurer (Level 5)")).toBe(false);
    expect(isEncounterCreature("Sample Adventurer", { isNpc: true })).toBe(false);
    expect(isEncounterCreature("Goblin (Boss)")).toBe(true);
  });
});
