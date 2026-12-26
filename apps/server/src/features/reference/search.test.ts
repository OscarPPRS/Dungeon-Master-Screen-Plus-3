import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { referenceSearch } from "./search.js";

it("ranks exact creatures and core sources first, and pages whole name groups", () => {
  const db = new Database(":memory:");
  try {
    db.exec(`
      CREATE TABLE records (id INTEGER PRIMARY KEY, ref TEXT, kind TEXT, name TEXT, source TEXT, facets TEXT, raw TEXT NOT NULL DEFAULT '{}');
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
    db.prepare("INSERT INTO records (ref, kind, name, source, facets, raw) VALUES (?, ?, ?, ?, '{}', ?)")
      .run("section/combat|phb", "section", "Combat", "PHB", JSON.stringify({
        entries: [{ type: "entries", name: "Cover", entries: ["The stone wall offers cover."] }],
      }));
    const search = referenceSearch(db);
    expect(search("cobertura", ["section"], 1, null, 0, true)[0]).toMatchObject({
      ref: "section/combat|phb", alias: "Cobertura", heading: "Cover",
    });
    expect(search("trasgo/goblin", ["creature"], 1, null, 0, true)[0]).toMatchObject({
      ref: "creature/goblin|mm", alias: "Trasgo",
    });
    const [goblin] = search("goblin", [], 1, null, 0, true);
    expect(goblin?.ref).toBe("creature/goblin|mm");
    expect(goblin?.alternatives?.map(item => item.ref)).toEqual(["creature/goblin|other", "language/goblin|phb"]);
    expect(search("goblin", [], 1, null, 1, true)[0]?.name).toBe("Goblin Boss");
    expect(search("goblin", ["language"], 1, null, 0, true)[0]?.kind).toBe("language");
  } finally {
    db.close();
  }
});

it("browses one, several or no kinds with the same order and the kind index for a single kind", () => {
  const db = new Database(":memory:");
  try {
    db.exec(`
      CREATE TABLE records (id INTEGER PRIMARY KEY, ref TEXT, kind TEXT, name TEXT, source TEXT, facets TEXT, raw TEXT NOT NULL DEFAULT '{}');
      CREATE INDEX records_kind_name ON records(kind, name COLLATE NOCASE, ref);
      CREATE VIRTUAL TABLE record_search USING fts5(name, body, content='');
    `);
    const record = db.prepare("INSERT INTO records (ref, kind, name, source, facets) VALUES (?, ?, ?, ?, '{}')");
    for (const [ref, kind, name] of [
      ["item/b|x", "item", "beta"], ["item/a2|x", "item", "Alpha"], ["item/a1|x", "item", "alpha"],
      ["spell/c|x", "spell", "Gamma"], ["creature/d|x", "creature", "Delta"],
    ]) record.run(ref, kind, name, "X");
    const search = referenceSearch(db);
    const refs = (kinds: Parameters<typeof search>[1], offset = 0) => search("", kinds, 10, null, offset).map(row => row.ref);
    expect(refs(["item"])).toEqual(["item/a1|x", "item/a2|x", "item/b|x"]);
    expect(refs(["item"], 1)).toEqual(["item/a2|x", "item/b|x"]);
    expect(refs(["item", "spell"])).toEqual(["item/a1|x", "item/a2|x", "item/b|x", "spell/c|x"]);
    expect(refs([])).toEqual(["item/a1|x", "item/a2|x", "item/b|x", "creature/d|x", "spell/c|x"]);
    const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT ref FROM records r WHERE r.kind = ?
      ORDER BY r.name COLLATE NOCASE, r.ref LIMIT 1`).all("item") as Array<{ detail: string }>;
    expect(plan.map(row => row.detail).join(" ")).not.toMatch(/TEMP B-TREE/);
  } finally {
    db.close();
  }
});
