import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BookRecord } from "@dmsp/shared";
import {
  bookStats, entriesToPlainText, getBookRecord, getResolvedCreature, highestEncounterCandidates, importBook, listByFacet, openBookDb, searchBook,
} from "./index.js";
import type { BookDb } from "./index.js";

const dataDir = fileURLToPath(new URL("../fixtures", import.meta.url));
const silent = () => {};

describe("5e book database", () => {
  let appDataDir: string;
  let db: BookDb;
  let result: ReturnType<typeof importBook>;

  beforeAll(() => {
    appDataDir = mkdtempSync(join(tmpdir(), "dmsp-5e-test-"));
    result = importBook({ dataDir, appDataDir, log: silent });
    db = openBookDb(result.file);
  });

  afterAll(() => {
    db?.close();
    if (appDataDir) rmSync(appDataDir, { recursive: true, force: true });
  });

  it("filters by metadata date and keeps the first duplicate", () => {
    expect(bookStats(db)).toEqual({
      total: 6, bySource: { MM: 2, PHB: 4 },
      byKind: { creature: 2, item: 1, spell: 1, condition: 1, section: 1 },
    });
    expect(result.sourceCounts.get("MM")).toEqual({ kept: 2, dropped: 1, duplicates: 1 });
    expect(result.sourceCounts.get("FUTURE")?.dropped).toBe(2);
    expect(result.sourceCounts.get("UNDATED")?.dropped).toBe(1);
    expect(result.sourceCounts.get("UNKNOWN")?.dropped).toBe(1);
  });

  it("normalizes records to the shared contract", () => {
    const goblin = BookRecord.parse(getBookRecord(db, "creature/goblin|mm"));
    expect(goblin).toMatchObject({
      kind: "creature", name: "Goblin", source: "MM", page: 166, srd: true,
      facets: { cr: 0.25, type: "humanoid", size: ["S"], environment: ["forest", "grassland"], alignment: ["N", "E"] },
    });
    expect(getBookRecord(db, "item/longsword|phb")?.facets).toMatchObject({ valueCp: 1500, weightLb: 3, itemType: "M" });
    expect(getBookRecord(db, "spell/fire-bolt|phb")?.facets).toEqual({ level: 0, school: "V" });
    expect(getBookRecord(db, "condition/prone|phb")).toMatchObject({ page: null, srd: false });
    expect(getBookRecord(db, "section/conditions|phb")?.raw).toMatchObject({ name: "Conditions" });
  });

  it("resolves copies for stat blocks and creature facets while retaining the original", () => {
    const ref = "creature/hobgoblin|mm";
    expect(getBookRecord(db, ref)?.raw).toMatchObject({ _copy: { name: "Goblin" } });
    expect(getResolvedCreature(db, ref)).toMatchObject({
      trait: [{ entries: [expect.stringContaining("The hobgoblin")] }],
      action: [{ name: "Longsword" }, { name: "Longbow (Hobgoblin)" }],
    });
    expect(getResolvedCreature(db, ref)?._copy).toBeUndefined();
    expect(listByFacet(db, { environment: " FOREST ", minCr: 0.5, maxCr: 0.5 }).map((row) => row.ref)).toEqual([ref]);
    expect(listByFacet(db, { environment: "desert" })).toEqual([]);
    const seen: string[] = [];
    expect(highestEncounterCandidates(db, { environment: " FOREST ", maxCr: 5 }, row => { seen.push(row.ref); return true; }))
      .toEqual([{ ref, name: "Hobgoblin", cr: 0.5, isNpc: false, isNamedCreature: false, fromAdventure: false }]);
    expect(seen).toEqual([ref]); // It stops at the lower CR without examining it.
    expect(highestEncounterCandidates(db, { environment: "forest", maxCr: 5 }, row => row.ref !== ref).map(row => row.ref))
      .toEqual(["creature/goblin|mm"]);
    expect(highestEncounterCandidates(db, { maxCr: 0.25 }, () => true).map(row => row.cr)).toEqual([0.25]);
    expect(highestEncounterCandidates(db, { environment: "desert", maxCr: 30 }, () => true)).toEqual([]);
  });

  it("ranks name matches first and searches entries with literal, prefix-matched tokens", () => {
    expect(searchBook(db, { q: "longsword" }).map((row) => row.ref)).toEqual(["item/longsword|phb", "creature/hobgoblin|mm"]);
    expect(searchBook(db, { q: '"mote of fi', kind: "spell", limit: 1 }).map((row) => row.name)).toEqual(["Fire Bolt"]);
    expect(searchBook(db, { q: "prone" }).map((row) => row.kind)).toEqual(["condition", "section"]);
    expect(searchBook(db, { q: "", limit: 1 })).toHaveLength(1);
    expect(searchBook(db, { q: "****" })).toEqual([]);
  });

  it("leaves an existing database readable after a failed rebuild and replaces it on success", () => {
    const otherDir = mkdtempSync(join(tmpdir(), "dmsp-5e-rebuild-"));
    try {
      const badData = join(otherDir, "data");
      const initial = importBook({ dataDir, appDataDir: otherDir, log: silent });
      mkdirSync(badData);
      writeFileSync(join(badData, "books.json"), '{"book":[]}');
      writeFileSync(join(badData, "adventures.json"), '{"adventure":[]}');
      writeFileSync(join(badData, "items.json"), "{");
      expect(() => importBook({ dataDir: badData, appDataDir: otherDir, log: silent })).toThrow("Cannot read");
      const previous = openBookDb(initial.file);
      try {
        expect(bookStats(previous).total).toBe(6);
      } finally {
        previous.close();
      }
      writeFileSync(join(badData, "items.json"), "{}");
      expect(importBook({ dataDir: badData, appDataDir: otherDir, log: silent }).stats.total).toBe(0);
    } finally {
      rmSync(otherDir, { recursive: true, force: true });
    }
  });
});

it("extracts display text and table values from nested entries", () => {
  expect(entriesToPlainText([
    "See {@b the {@creature goblin|mm|goblins}} and {@spell fire bolt|phb}.",
    { type: "table", colLabels: ["Roll"], rows: [[1, "{@dice 1d4|one die}"]] },
  ])).toBe("See the goblins and fire bolt. Roll 1 one die");
});
