import { describe, expect, it } from "vitest";
import { encounterDifficulty, encounterTargetCr, isEncounterCreature } from "./encounters.js";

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

  it("targets the difficulty band that matches the zone danger", () => {
    const party = [3, 3, 3, 3, 3];
    expect(encounterTargetCr("wild", 3, party)).toBe(1);
    expect(encounterDifficulty([{ cr: 1, count: 3 }], party).difficulty).toBe("hard");
    for (const danger of ["safe", "frontier", "wild", "deadly"] as const) {
      for (const count of [1, 2, 4, 8]) {
        const cr = encounterTargetCr(danger, count, party);
        expect(["trivial", "easy", "medium", "hard", "deadly"].indexOf(encounterDifficulty([{ cr, count }], party).difficulty),
          `${danger} × ${count}`).toBeLessThanOrEqual({ safe: 2, frontier: 3, wild: 4, deadly: 4 }[danger]);
      }
    }
    expect(encounterTargetCr("safe", 20, [1])).toBe(0);
  });
});
