import { describe, expect, it } from "vitest";
import type { Session } from "./SessionsPage.js";
import { filterLoot, formatCp, lootLedger, matchText, recipients, searchJournal, totalCp } from "./journal.js";

const prep = { characters: "", opening: "", scenes: "", discoveries: "", locations: "", npcs: "", opposition: "", rewards: "" };
const base = { campaignId: "c", updatedAt: "2026-01-01T00:00:00.000Z", version: 1, deletedAt: null, prep };
const old: Session = {
  ...base, id: "a", name: "The bridge", status: "played", createdAt: "2026-01-01T00:00:00.000Z",
  prep: { ...prep, discoveries: "- The ferryman is a **cultist**" },
  log: [{ id: "l1", at: "2026-01-01T20:00:00.000Z", text: "Met @[Mara](entity:11111111-1111-4111-8111-111111111111) at the ferry" }],
  outcome: { summary: "Crossed the river.", xp: 300, xpNote: "", treasure: "", consequences: "The guild wants the ferry back" },
  loot: [{ id: "x1", at: "2026-01-01T21:00:00.000Z", item: "Silver ring", quantity: 1, valueCp: 2500, source: "location",
    sourceId: null, sourceLabel: "Ferry house", recipient: "@[Iria](entity:22222222-2222-4222-8222-222222222222)" }],
};
const recent: Session = {
  ...base, id: "b", name: "Canción del río", status: "ready", createdAt: "2026-02-01T00:00:00.000Z",
  log: [{ id: "l2", at: "2026-02-01T20:00:00.000Z", text: "The FERRY sank" }],
  loot: [{ id: "x2", at: "2026-02-01T21:00:00.000Z", item: "Potion of healing", quantity: 2, valueCp: 10000, source: "shop",
    sourceId: null, sourceLabel: "Alchemist", recipient: "Doran" }],
  improvised: [{ id: "n1", at: "2026-02-01T20:30:00.000Z", name: "Ólafur", line: "Ferry pilot with a limp", locationId: null }],
};

describe("journal search", () => {
  it("finds every term in a field, case and accent insensitive, newest session first", () => {
    const results = searchJournal([old, recent], "ferry");
    expect(results.map(result => result.session.id)).toEqual(["b", "a"]);
    expect(results[0]!.hits.map(hit => hit.field)).toEqual(["log", "improvised"]);
    expect(results[1]!.hits.map(hit => hit.field)).toEqual(["discoveries", "log", "consequences", "loot"]);
    expect(searchJournal([old, recent], "cancion")[0]!.hits[0]).toMatchObject({ field: "name", text: "Canción del río" });
    expect(searchJournal([old, recent], "olafur pilot")[0]!.hits[0]!.field).toBe("improvised");
    expect(searchJournal([old, recent], "ferry dragon")).toEqual([]);
    expect(searchJournal([old, recent], "   ")).toEqual([]);
  });

  it("reads mentions as labels and highlights the matched ranges in the snippet", () => {
    const hit = matchText("Met @[Mara](entity:1) at the ferry", ["mara"])!;
    expect(hit.text).toBe("Met Mara at the ferry");
    expect(hit.ranges).toEqual([[4, 8]]);
    const long = "a".repeat(200) + " clue " + "b".repeat(200);
    const snippet = matchText(long, ["clue"], 10)!;
    expect(snippet.text.startsWith("…") && snippet.text.endsWith("…")).toBe(true);
    const [from, to] = snippet.ranges[0]!;
    expect(snippet.text.slice(from, to)).toBe("clue");
    const accented = matchText("Él vio la Canción", ["cancion", "el"])!;
    expect(accented.ranges.map(([a, b]) => accented.text.slice(a, b))).toEqual(["Él", "Canción"]);
  });
});

describe("loot ledger", () => {
  it("lists every award with its session, filters by source, session, recipient and text and totals the value", () => {
    const rows = lootLedger([old, recent]);
    expect(rows.map(row => row.entry.id)).toEqual(["x2", "x1"]);
    expect(rows[1]!.session).toMatchObject({ id: "a", name: "The bridge" });
    expect(filterLoot(rows, { source: "shop" }).map(row => row.entry.id)).toEqual(["x2"]);
    expect(filterLoot(rows, { sessionId: "a" }).map(row => row.entry.id)).toEqual(["x1"]);
    expect(filterLoot(rows, { recipient: "iria" }).map(row => row.entry.id)).toEqual(["x1"]);
    expect(filterLoot(rows, { query: "ferry ring" }).map(row => row.entry.id)).toEqual(["x1"]);
    expect(recipients(rows)).toEqual(["Doran", "Iria"]);
    expect(totalCp(rows)).toBe(12500);
  });

  it("formats copper as coins", () => {
    expect(formatCp(12500)).toBe("125 gp");
    expect(formatCp(1234, "es")).toBe("12 po 3 pp 4 pc");
    expect(formatCp(0)).toBe("0 cp");
  });
});
