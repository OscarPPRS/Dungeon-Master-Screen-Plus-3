import type { BookDb } from "@dmsp/data-5e";
import type { BookKind, BookRecord } from "@dmsp/shared";

type Summary = Pick<BookRecord, "ref" | "kind" | "name" | "source" | "facets">;
type Row = Omit<Summary, "facets"> & { facets: string };

// Keep the importer's FTS ranking across all selected kinds and read only summary columns.
export function referenceSearch(db: BookDb) {
  const columns = "r.ref, r.kind, r.name, r.source, r.facets";
  const filter = "(@kinds IS NULL OR r.kind IN (SELECT value FROM json_each(@kinds)))";
  const browse = db.prepare(`
    SELECT ${columns} FROM records r WHERE ${filter}
    ORDER BY r.name COLLATE NOCASE, r.ref LIMIT @limit OFFSET @offset
  `);
  const search = db.prepare(`
    SELECT ${columns} FROM record_search JOIN records r ON r.id = record_search.rowid
    WHERE record_search MATCH @match AND ${filter}
    ORDER BY r.name = @query COLLATE NOCASE DESC,
      r.id IN (SELECT rowid FROM record_search WHERE record_search MATCH @nameMatch) DESC,
      r.ref = @preferredRef DESC,
      bm25(record_search, 10.0, 1.0), r.name COLLATE NOCASE, r.ref
    LIMIT @limit OFFSET @offset
  `);

  return (query: string, kinds: BookKind[], limit: number, preferredRef: string | null, offset = 0): Summary[] => {
    const args = { kinds: kinds.length ? JSON.stringify(kinds) : null, limit, offset };
    const tokens = query.match(/[\p{L}\p{N}\p{M}]+/gu);
    if (query && !tokens) return [];
    const match = tokens?.map(token => `"${token}"*`).join(" AND ");
    const rows = (match
      ? search.all({ ...args, query, match, preferredRef, nameMatch: `name : (${match})` })
      : browse.all(args)) as Row[];
    return rows.map(row => ({ ...row, facets: JSON.parse(row.facets) }));
  };
}
