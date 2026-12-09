import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { referenceSearch } from "./search.js";

it("ranks exact creatures and core sources first, and pages whole name groups", () => {
  const db = new Database(":memory:");
  try {
    db.exec(`
      CREATE TABLE records (id INTEGER PRIMARY KEY, ref TEXT, kind TEXT, name TEXT, source TEXT, facets TEXT);
      CREATE VIRTUAL TABLE record_search USING fts5(name, body, content='');
    `);
    const record = db.prepare("INSERT INTO records (ref, kind, name, source, facets) VALUES (?, ?, ?, ?, '{}')");
    const index = db.prepare("INSERT INTO record_search(rowid, name, body) VALUES (?, ?, '')");
    for (const [ref, kind, name, source] of [
      ["language/goblin|phb", "language", "Goblin", "PHB"],
      ["creature/goblin|other", "creature", "Goblin", "OTHER"],
      ["creature/goblin|mm", "creature", "Goblin", "MM"],
      ["creature/goblin boss|mm", "creature", "Goblin Boss", "MM"],
    ]) {
      index.run(record.run(ref, kind, name, source).lastInsertRowid, name);
    }
    const search = referenceSearch(db);
    const [goblin] = search("goblin", [], 1, null, 0, true);
    expect(goblin?.ref).toBe("creature/goblin|mm");
    expect(goblin?.alternatives?.map(item => item.ref)).toEqual(["creature/goblin|other", "language/goblin|phb"]);
    expect(search("goblin", [], 1, null, 1, true)[0]?.name).toBe("Goblin Boss");
    expect(search("goblin", ["language"], 1, null, 0, true)[0]?.kind).toBe("language");
  } finally {
    db.close();
  }
});
