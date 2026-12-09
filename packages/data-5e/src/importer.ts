import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import Database from "better-sqlite3";
import { bookRef, isAllowedSource } from "@dmsp/shared";
import type { BookKind, BookRecord } from "@dmsp/shared";
import { creatureResolver } from "./copy.js";
import { facetsFor } from "./facets.js";
import { object, objects } from "./json.js";
import type { JsonObject } from "./json.js";
import { entriesToPlainText } from "./text.js";
import { bookStats } from "./query.js";

type Mapping = readonly [key: string, kind: BookKind];
const collections: [file: string, ...Mapping[]][] = [
  ["items.json", ["item", "item"], ["itemGroup", "item"]],
  ["items-base.json", ["baseitem", "item"]],
  ["spells/spells-*.json", ["spell", "spell"]],
  ["conditionsdiseases.json", ["condition", "condition"], ["disease", "disease"], ["status", "condition"]],
  ["actions.json", ["action", "action"]],
  ["variantrules.json", ["variantrule", "rule"]],
  ["senses.json", ["sense", "sense"]],
  ["skills.json", ["skill", "skill"]],
  ["races.json", ["race", "race"], ["subrace", "race"]],
  ["backgrounds.json", ["background", "background"]],
  ["feats.json", ["feat", "feat"]],
  ["optionalfeatures.json", ["optionalfeature", "optionalfeature"]],
  ["class/class-*.json", ["class", "class"], ["subclass", "subclass"]],
  ["deities.json", ["deity", "deity"]],
  ["languages.json", ["language", "language"]],
  ["trapshazards.json", ["trap", "trap"], ["hazard", "hazard"]],
  ["tables.json", ["table", "table"], ["tableGroup", "table"]],
  ["generated/gendata-tables.json", ["table", "table"], ["tableGroup", "table"]],
  ["encounters.json", ["encounter", "encounter-table"]],
  ["loot.json", ["individual", "loot"], ["hoard", "loot"], ["dragon", "loot"],
    ["gems", "loot"], ["artObjects", "loot"], ["magicItems", "loot"]],
];

const schema = `
  CREATE TABLE records (
    id INTEGER PRIMARY KEY,
    ref TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    source TEXT NOT NULL,
    page INTEGER,
    srd INTEGER NOT NULL,
    facets TEXT NOT NULL,
    raw TEXT NOT NULL,
    resolved TEXT
  );
  CREATE INDEX records_kind_name ON records(kind, name COLLATE NOCASE, ref);
  CREATE INDEX creature_cr ON records(json_extract(facets, '$.cr')) WHERE kind = 'creature';
  CREATE TABLE creature_environments (
    environment TEXT NOT NULL,
    recordId INTEGER NOT NULL REFERENCES records(id),
    PRIMARY KEY (environment, recordId)
  ) WITHOUT ROWID;
  CREATE VIRTUAL TABLE record_search USING fts5(name, body, content='', tokenize='unicode61');
`;

function read(file: string, required = false): JsonObject {
  try {
    const data = object(JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")));
    if (!data) throw new Error("expected a JSON object");
    return data;
  } catch (error) {
    if (!required && (error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error(`Cannot read ${file}`, { cause: error });
  }
}

function files(root: string, pattern: string): string[] {
  if (!pattern.includes("*")) return [join(root, pattern)];
  const [directory, filename] = pattern.split("/") as [string, string];
  const [prefix, suffix] = filename.split("*") as [string, string];
  const folder = join(root, directory);
  try {
    return readdirSync(folder)
      .filter((name) => name.startsWith(prefix) && name.endsWith(suffix))
      .sort()
      .map((name) => join(folder, name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

function sourceId(value: unknown): string {
  return typeof value === "string" ? value.toUpperCase() : "";
}

function searchableText(kind: BookKind, data: JsonObject): string {
  if (kind === "section") return entriesToPlainText(data.entries);
  return entriesToPlainText(Object.fromEntries(Object.entries(data).filter(([key]) => key !== "name")));
}

export interface ImportBookOptions {
  dataDir: string;
  appDataDir: string;
  log?: (message: string) => void;
}

export function importBook({ dataDir, appDataDir, log = console.log }: ImportBookOptions) {
  const started = performance.now();
  const allowedSources = new Set<string>();
  const allowedPublications = new Set<string>();
  const bookSources = new Set<string>();
  const adventureSources = new Set<string>();
  for (const kind of ["book", "adventure"] as const) {
    for (const publication of objects(read(join(dataDir, kind + "s.json"), true)[kind])) {
      if (!isAllowedSource(typeof publication.published === "string" ? publication.published : null)) continue;
      const source = sourceId(publication.source ?? publication.id);
      if (source) allowedSources.add(source);
      if (source) (kind === "book" ? bookSources : adventureSources).add(source);
      if (publication.id) allowedPublications.add(kind + ":" + sourceId(publication.id));
    }
  }

  const sourceCounts = new Map<string, { kept: number; dropped: number; duplicates: number }>();
  const copyIssues = new Map<string, number>();
  const monsters = files(dataDir, "bestiary/bestiary-*.json").flatMap((file) => objects(read(file).monster));
  const resolveMonster = creatureResolver(monsters, objects(read(join(dataDir, "bestiary/template.json")).monsterTemplate),
    allowedSources, (issue) => copyIssues.set(issue, (copyIssues.get(issue) ?? 0) + 1));
  const classesBySpell = read(join(dataDir, "generated/gendata-spell-source-lookup.json"));

  mkdirSync(appDataDir, { recursive: true });
  const file = resolve(appDataDir, "book.sqlite");
  const tempDir = mkdtempSync(join(appDataDir, ".book-build-"));
  const tempFile = join(tempDir, "book.sqlite");
  try {
    const db = new Database(tempFile);
    let stats;
    try {
      db.transaction(() => {
        db.exec(schema);
        const insert = db.prepare(`
          INSERT INTO records(ref, kind, name, source, page, srd, facets, raw, resolved)
          VALUES (@ref, @kind, @name, @source, @page, @srd, @facets, @raw, @resolved)
          ON CONFLICT(ref) DO NOTHING
        `);
        const indexText = db.prepare("INSERT INTO record_search(rowid, name, body) VALUES (?, ?, ?)");
        const insertEnvironment = db.prepare("INSERT OR IGNORE INTO creature_environments VALUES (?, ?)");

        function add(kind: BookKind, raw: JsonObject, parentSource?: string, eligible = true): void {
          const source = sourceId(raw.source ?? parentSource);
          const counts = sourceCounts.get(source || "(missing)") ?? { kept: 0, dropped: 0, duplicates: 0 };
          sourceCounts.set(source || "(missing)", counts);
          const name = raw.name;
          if (!eligible || !allowedSources.has(source) || typeof name !== "string" || !name.trim()) {
            counts.dropped++;
            return;
          }
          const resolved = kind === "creature" ? resolveMonster(raw) : raw;
          const data = resolved ?? raw;
          const facets = facetsFor(kind, data);
          // Adventure-specific stat blocks (named NPCs, reskins like "Barovian Scout") stay out of random encounters.
          if (kind === "creature" && adventureSources.has(source) && !bookSources.has(source)) facets.fromAdventure = true;
          if (kind === "spell") {
            const associations = object(object(object(classesBySpell[source.toLowerCase()])?.[name.toLowerCase()])?.class);
            if (associations) {
              facets.classes = Object.entries(associations)
                .filter(([classSource]) => allowedSources.has(sourceId(classSource)))
                .flatMap(([classSource, names]) =>
                  Object.keys(object(names) ?? {}).map((className) => ({ name: className, source: sourceId(classSource) })));
            }
          }
          const record: BookRecord = {
            ref: bookRef(kind, name, source), kind, name, source,
            page: typeof raw.page === "number" && Number.isInteger(raw.page) ? raw.page : null,
            srd: raw.srd === true || typeof raw.srd === "string" && raw.srd.length > 0,
            facets, raw,
          };
          const result = insert.run({
            ...record, srd: Number(record.srd), facets: JSON.stringify(facets),
            raw: JSON.stringify(raw), resolved: resolved && resolved !== raw ? JSON.stringify(resolved) : null,
          });
          if (!result.changes) {
            counts.duplicates++;
            counts.dropped++;
            log(`Duplicate ref: ${record.ref}`);
            return;
          }
          counts.kept++;
          indexText.run(result.lastInsertRowid, name, searchableText(kind, data));
          if (kind === "creature" && Array.isArray(facets.environment)) {
            for (const environment of facets.environment) {
              insertEnvironment.run(String(environment).toLowerCase(), result.lastInsertRowid);
            }
          }
        }

        for (const raw of monsters) add("creature", raw);
        for (const [pattern, ...mappings] of collections) {
          for (const path of files(dataDir, pattern)) {
            const data = read(path);
            for (const [key, kind] of mappings) {
              for (const raw of objects(data[key])) add(kind, raw);
            }
          }
        }
        for (const kind of ["book", "adventure"] as const) {
          for (const path of files(dataDir, `${kind}/${kind}-*.json`)) {
            const content = read(path)[kind + "Data"];
            for (const publication of Array.isArray(content) ? objects(content) : objects([content])) {
              const eligible = allowedPublications.has(kind + ":" + sourceId(publication.id ?? publication.source));
              for (const chapter of objects(publication.data)) {
                add("section", chapter, sourceId(publication.source ?? publication.id), eligible);
              }
            }
          }
        }
        db.exec("INSERT INTO record_search(record_search) VALUES ('optimize')");
      })();
      stats = bookStats(db);
    } finally {
      db.close();
    }
    const sizeBytes = statSync(tempFile).size;
    renameSync(tempFile, file);
    for (const [source, counts] of [...sourceCounts].sort(([a], [b]) => a.localeCompare(b))) {
      log(`${source}: ${counts.kept} kept, ${counts.dropped} dropped (${counts.duplicates} duplicate refs)`);
    }
    for (const [issue, count] of copyIssues) log(`Creature copy: ${issue} (${count})`);
    return { file, sizeBytes, elapsedMs: performance.now() - started, stats, sourceCounts, copyIssues };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}
