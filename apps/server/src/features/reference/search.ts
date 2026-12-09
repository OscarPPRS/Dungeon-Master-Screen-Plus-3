import { referenceAlias } from "@dmsp/data-5e/aliases";
import type { BookDb } from "@dmsp/data-5e";
import type { BookKind, BookRecord } from "@dmsp/shared";

type Summary = Pick<BookRecord, "ref" | "kind" | "name" | "source" | "facets">;
type SearchItem = Summary & { alternatives?: Summary[]; alias?: string; heading?: string };
type Row = Omit<Summary, "facets"> & { facets: string };

const kindRank = `CASE r.kind
  WHEN 'creature' THEN 0 WHEN 'spell' THEN 1 WHEN 'condition' THEN 2
  WHEN 'item' THEN 3 WHEN 'rule' THEN 4 WHEN 'section' THEN 5
  WHEN 'race' THEN 8 WHEN 'language' THEN 9 ELSE 7 END`;

export function referenceSearch(db: BookDb) {
  const columns = "r.ref, r.kind, r.name, r.source, r.facets";
  const filter = "(@kinds IS NULL OR r.kind IN (SELECT value FROM json_each(@kinds)))";
  const browse = db.prepare(`
    SELECT ${columns} FROM records r WHERE ${filter}
    ORDER BY r.name COLLATE NOCASE, r.ref LIMIT @limit OFFSET @offset
  `);
  const aliasRecords = db.prepare(`
    SELECT ${columns} FROM records r
    WHERE r.name = @name COLLATE NOCASE AND r.kind = @kind
      AND (@heading IS NULL OR EXISTS (
        SELECT 1 FROM json_tree(r.raw, '$.entries') entry
        WHERE entry.key = 'name' AND entry.value = @heading COLLATE NOCASE
      ))
    ORDER BY upper(r.source) IN ('PHB', 'MM', 'DMG') DESC, r.ref
  `);
  const ranked = `
    SELECT ${columns}, lower(trim(r.name)) AS group_name,
      r.name = @query COLLATE NOCASE AS exact_name,
      r.id IN (SELECT rowid FROM record_search WHERE record_search MATCH @nameMatch) AS matching_name,
      r.ref = @preferredRef AS preferred,
      ${kindRank} AS kind_rank,
      upper(r.source) IN ('PHB', 'MM', 'DMG') AS core_source,
      bm25(record_search, 10.0, 1.0) AS relevance
    FROM record_search JOIN records r ON r.id = record_search.rowid
    WHERE record_search MATCH @match AND ${filter}
  `;
  const order = "exact_name DESC, matching_name DESC, preferred DESC, kind_rank, core_source DESC, relevance, name COLLATE NOCASE, ref";
  const search = db.prepare(`
    WITH matches AS MATERIALIZED (${ranked})
    SELECT ref, kind, name, source, facets FROM matches ORDER BY ${order} LIMIT @limit OFFSET @offset
  `);
  const groups = db.prepare(`
    WITH matches AS MATERIALIZED (${ranked}), grouped AS (
      SELECT *, row_number() OVER (PARTITION BY group_name ORDER BY ${order}) AS position FROM matches
    ), page AS MATERIALIZED (
      SELECT * FROM grouped WHERE position = 1 ORDER BY ${order} LIMIT @limit OFFSET @offset
    )
    SELECT g.ref, g.kind, g.name, g.source, g.facets, g.group_name
    FROM page JOIN grouped g USING (group_name)
    ORDER BY ${order.split(", ").map(column => "page." + column).join(", ")}, g.position
  `);
  const decode = ({ facets, ref, kind, name, source }: Row): Summary =>
    ({ ref, kind, name, source, facets: JSON.parse(facets) });

  return (query: string, kinds: BookKind[], limit: number, preferredRef: string | null, offset = 0, grouped = false): SearchItem[] => {
    const alias = referenceAlias(query, kinds);
    if (alias) {
      const rows = (aliasRecords.all({ name: alias.english, kind: alias.kind, heading: alias.heading ?? null }) as Row[])
        .map(row => ({ ...decode(row), alias: alias.spanish, heading: alias.heading }));
      if (rows.length) {
        if (grouped) return offset ? [] : [{ ...rows[0]!, alternatives: rows.slice(1) }];
        return rows.slice(offset, offset + limit);
      }
    }
    const args = { kinds: kinds.length ? JSON.stringify(kinds) : null, limit, offset };
    const tokens = query.match(/[\p{L}\p{N}\p{M}]+/gu);
    if (query && !tokens) return [];
    const match = tokens?.map(token => `"${token}"*`).join(" AND ");
    if (!match) return (browse.all(args) as Row[]).map(decode);
    const searchArgs = { ...args, query, match, preferredRef, nameMatch: `name : (${match})` };
    if (!grouped) return (search.all(searchArgs) as Row[]).map(decode);
    const results = new Map<string, Summary & { alternatives: Summary[] }>();
    for (const row of groups.all(searchArgs) as Array<Row & { group_name: string }>) {
      const existing = results.get(row.group_name);
      if (existing) existing.alternatives.push(decode(row));
      else results.set(row.group_name, { ...decode(row), alternatives: [] });
    }
    return [...results.values()];
  };
}
