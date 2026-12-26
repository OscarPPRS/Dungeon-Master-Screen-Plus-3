import { afterEach, expect, it, vi } from "vitest";
import { fingerprint, lastEncounter, readContext, rememberEncounter, turnKey, writeContext } from "./context.js";
import type { Encounter } from "./model.js";

function encounter(patch: Partial<Encounter> = {}): Encounter {
  return { id: "a", campaignId: "campaign", name: "Bridge", version: 0, createdAt: "", updatedAt: "", deletedAt: null,
    round: 2, activeId: "wolf", acted: ["nara"], finished: false,
    combatants: [{ id: "wolf", name: "Wolf", initiative: 8, hp: 8, maxHp: 11, conditions: [] }], ...patch };
}

function stubStorage(quota = Infinity) {
  const entries = new Map<string, string>();
  vi.stubGlobal("window", { sessionStorage: {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (value.length > quota) throw new Error("Quota");
      entries.set(key, value);
    },
  } });
}

afterEach(() => vi.unstubAllGlobals());

it("fingerprints the game state regardless of key order, sync fields, log and undefined values", () => {
  const base = encounter();
  const wolf = { conditions: [], maxHp: 11, hp: 8, initiative: 8, name: "Wolf", id: "wolf", tempHp: undefined };
  expect(fingerprint(encounter({ version: 7, updatedAt: "later", log: [{ at: "x", text: "y" }], combatants: [wolf] }))).toBe(fingerprint(base));
  expect(fingerprint(encounter({ round: 3 }))).not.toBe(fingerprint(base));
  expect(fingerprint(encounter({ combatants: [{ ...wolf, hp: 7 }] }))).not.toBe(fingerprint(base));
});

it("restores the place only on the same turn, and undo always", () => {
  stubStorage();
  const row = encounter();
  const undo = [{ before: encounter({ round: 1 }), after: fingerprint(row) }];
  writeContext("campaign", "a", { selection: "wolf", targets: ["wolf"], scroll: 420, turn: turnKey(row), undo });
  expect(readContext(row)).toEqual({ selection: "wolf", targets: ["wolf"], scroll: 420, undo });
  expect(readContext(encounter({ round: 3 }))).toEqual({ targets: [], undo });
  expect(readContext(encounter({ campaignId: "other" }))).toEqual({ targets: [], undo: [] });
  rememberEncounter("campaign", "a");
  expect(lastEncounter("campaign")).toBe("a");
  expect(lastEncounter("other")).toBeUndefined();
  rememberEncounter("campaign", "");
  expect(lastEncounter("campaign")).toBeUndefined();
});

it("drops the oldest undo steps when storage is full and survives blocked storage", () => {
  stubStorage(1500);
  const undo = Array.from({ length: 10 }, (_, index) => ({ before: encounter(), after: String(index) }));
  writeContext("campaign", "a", { targets: [], turn: "", undo });
  const kept = readContext(encounter()).undo;
  expect(kept.length).toBeGreaterThan(0);
  expect(kept.length).toBeLessThan(10);
  expect(kept.at(-1)?.after).toBe("9");
  vi.stubGlobal("window", { get sessionStorage(): Storage { throw new Error("blocked"); } });
  expect(() => writeContext("campaign", "a", { targets: [], turn: "", undo })).not.toThrow();
  expect(readContext(encounter())).toEqual({ targets: [], undo: [] });
});
