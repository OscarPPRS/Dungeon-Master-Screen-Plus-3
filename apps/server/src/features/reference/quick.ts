import { getBookRecord, type BookDb } from "@dmsp/data-5e";
import type { BookRecord } from "@dmsp/shared";

type Link = Pick<BookRecord, "ref" | "name"> & { heading?: string };

const combat = "section/combat|phb";
const adventuring = "section/adventuring|phb";
const topics = [
  { name: "Cover", chapter: combat },
  { name: "Grappling", chapter: combat },
  { name: "Shoving a Creature", chapter: combat },
  { name: "Advantage and Disadvantage", chapter: "section/using-ability-scores|phb" },
  { name: "Concentration", chapter: "section/spellcasting|phb" },
  { name: "Actions in Combat", chapter: combat },
  { name: "Resting", chapter: adventuring },
  { name: "Short Rest", chapter: adventuring },
  { name: "Long Rest", chapter: adventuring },
  { name: "Travel Pace", chapter: adventuring },
  { name: "Jumping", chapter: adventuring },
  { name: "Falling", chapter: adventuring, fallback: "rule/falling|xge" },
  { name: "Suffocating", chapter: adventuring },
  { name: "Vision and Light", chapter: adventuring },
  { name: "Hiding", chapter: "section/using-ability-scores|phb" },
  { name: "Exhaustion", fallback: "condition/exhaustion|phb", chapter: "section/conditions|phb" },
];

export function quickReference(db: BookDb) {
  const conditions = db.prepare(`
    SELECT ref, name FROM records WHERE kind = 'condition' AND source = 'PHB'
    AND ref NOT IN ('condition/concentration|phb', 'condition/surprised|phb')
    ORDER BY name COLLATE NOCASE
  `).all() as Link[];
  const hasHeading = db.prepare(`
    SELECT 1 FROM records r, json_tree(r.raw, '$.entries') entry
    WHERE r.ref = ? AND entry.key = 'name' AND entry.value = ? COLLATE NOCASE
    LIMIT 1
  `);
  const rules = topics.flatMap(({ name, fallback, chapter }): Link[] => {
    if (hasHeading.get(chapter, name)) return [{ name, ref: chapter, heading: name }];
    if (name === "Actions in Combat") {
      return db.prepare(`
        SELECT ref, name FROM records WHERE kind = 'action' AND source = 'PHB'
        ORDER BY name COLLATE NOCASE
      `).all() as Link[];
    }
    const record = fallback && getBookRecord(db, fallback);
    return record ? [{ name, ref: record.ref }] : [];
  });
  return { conditions, rules };
}
