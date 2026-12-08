# 5e book database

Set `FIVETOOLS_DATA_DIR` to the local 5e.tools data folder and
`APP_DATA_DIR` to the directory that should hold the output. The CLI reads
the environment and the optional `.env` in the directory where npm was invoked.

```sh
npm run import:5e --workspace @dmsp/data-5e
```

The importer requires `books.json` and `adventures.json`. Individual content
collections are optional. The CLI rebuilds `book.sqlite` in a transaction and
renames it into place after closing the temporary database. Close active
connections before rebuilding on Windows if they prevent replacement. Reopen
connections after a rebuild to read the new database.

The edition cutoff is 2024-09-01. Publication metadata determines the eligible
sources. Source counts include duplicate refs in the dropped count. The first
record for a ref wins. Status entries use the shared `condition` kind. Book
and adventure imports produce named top-level `section` records. When two
sections share the same name and source, the shared ref format makes them
duplicates. Generated tables and spell class associations are loaded when
available. Generic magic item variants are left unexpanded.

```ts
import {
  bookStats, getBookRecord, getResolvedCreature, listByFacet, openBookDb, searchBook,
} from "@dmsp/data-5e";

const db = openBookDb(pathToBookSqlite);
try {
  const results = searchBook(db, { q: "goblin", kind: "creature", limit: 10 });
  const forestCreatures = listByFacet(db, { environment: "forest", minCr: 0.25, maxCr: 2 });
  const original = getBookRecord(db, "creature/goblin|mm");
  const statBlock = getResolvedCreature(db, "creature/goblin|mm");
  const stats = bookStats(db);
} finally {
  db.close();
}
```

`importBook({ dataDir, appDataDir, log })` exposes the same rebuild programmatically.
Search uses ANDed tokens with prefix matching and prioritizes names. A blank
query browses records sorted by name. Creature CR bounds are inclusive, and
creatures with unknown CR are excluded when a bound is supplied.

## Creature copies

`BookRecord.raw` is the original source object. Use `getResolvedCreature` for a
stat block ready to render. Search text and creature facets use the effective
stat block. If a parent is missing, excluded or cyclic, the original record
remains available and the effective stat block is unavailable.

The resolver handles chained copies, source metadata preservation, template
root values, regular-expression text replacement, property set and delete,
and common array operations (append, prepend, insert, replace, remove and
append-if-absent). It approximates 5e.tools template precedence and wildcard
entry selection. It does not evaluate dynamic placeholders or implement
specialized spellcasting, proficiency, sense, scalar, size or other template
operations. Unsupported operations and missing or edition-excluded templates
are counted in the import summary. Non-creature copies remain verbatim.
