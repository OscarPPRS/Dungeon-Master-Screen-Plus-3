import { z } from "zod";

/**
 * Normalized book content produced by D1 (Data 5e) from the 5e.tools JSON.
 * The original 5e.tools object is kept verbatim in `raw` so D2 (Renderer) can draw it.
 *
 * BookRef format: `<kind>/<name slug>|<source>` in lowercase, e.g. `creature/goblin|mm`,
 * `item/longsword|phb`, `spell/fireball|phb`, `rule/cover|phb`.
 */
export const BOOK_KINDS = [
  "creature", "item", "spell", "condition", "disease", "action", "rule", "sense", "skill",
  "race", "class", "subclass", "background", "feat", "optionalfeature", "deity", "language",
  "trap", "hazard", "table", "loot", "encounter-table", "book", "adventure", "section",
] as const;
export const BookKind = z.enum(BOOK_KINDS);
export type BookKind = z.infer<typeof BookKind>;

export const BookRecord = z.object({
  ref: z.string(),
  kind: BookKind,
  name: z.string(),
  source: z.string(), // upper-case 5e.tools source id, e.g. "MM"
  page: z.number().int().nullable(),
  /** True when the record is part of the SRD 5.1 (CC-BY-4.0) — the only content allowed in tests and fixtures. */
  srd: z.boolean(),
  /** Search/filter facets. Creature: cr, type, size, environment[]; item: rarity, valueCp, weightLb, itemType; spell: level, school. */
  facets: z.record(z.string(), z.unknown()),
  raw: z.unknown(),
});
export type BookRecord = z.infer<typeof BookRecord>;

export function slug(name: string): string {
  return name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function bookRef(kind: BookKind, name: string, source: string): string {
  return `${kind}/${slug(name)}|${source.toLowerCase()}`;
}

export function parseBookRef(ref: string): { kind: string; slug: string; source: string } | null {
  const m = /^([a-z-]+)\/([^|]+)\|(.+)$/.exec(ref);
  return m ? { kind: m[1]!, slug: m[2]!, source: m[3]! } : null;
}

/**
 * Edition rule (decided 2026-12-08): only 5e 2014 content. Every source published on or after
 * the 2024 Player's Handbook release is excluded, as is anything with no publication date.
 * Dates come from `books.json` / `adventures.json` (`published`).
 */
export const EDITION_CUTOFF = "2024-09-01";

export function isAllowedSource(published: string | null | undefined): boolean {
  return typeof published === "string" && /^\d{4}-\d{2}-\d{2}$/.test(published) && published < EDITION_CUTOFF;
}
