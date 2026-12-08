import { lstatSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { openDb } from "../../apps/server/src/db/db.js";
import { Mapping, planImport } from "./plan.js";
import { applyImport } from "./stage.js";

const usage = "tsx tools/import-notion/cli.ts --export <extracted directory> --mapping <JSON> [--details] [--apply-to-stage <directory>]";

async function main() {
  const { values } = parseArgs({
    options: {
      export: { type: "string" },
      mapping: { type: "string" },
      details: { type: "boolean" },
      "apply-to-stage": { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (!values.export || !values.mapping) throw new Error(usage);

  let mapping: Mapping;
  try {
    const json = await readFile(values.mapping, "utf8");
    mapping = Mapping.parse(JSON.parse(json.replace(/^\uFEFF/, "")));
  } catch {
    throw new Error("Cannot read mapping JSON or it does not match the documented format.");
  }
  const plan = await planImport(values.export, mapping);
  const types = Object.fromEntries([...new Set(plan.entities.map((entity) => entity.type))]
    .map((type) => [type, plan.entities.filter((entity) => entity.type === type).length]));
  const stage = values["apply-to-stage"];
  const result = {
    mode: stage === undefined ? "dry-run" : "staged",
    campaignId: plan.campaign.id,
    pages: plan.entities.length,
    types,
    nestedPages: plan.hierarchy.size,
    resolvedLinks: plan.resolvedLinks,
    unresolvedLinks: plan.unresolvedLinks,
    csvFilesSkipped: plan.csvFiles,
    ...(values.details && {
      mapping: plan.entities.map(({ id, type, parentId }) => ({
        id, type, parentId, sourceParentId: plan.hierarchy.get(id) ?? null,
      })),
    }),
  };
  if (stage === undefined) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (!stage.trim()) throw new Error("Provide an explicit staging directory.");
  const file = resolve(stage, "notion-import.sqlite");
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const info = lstatSync(file + suffix, { throwIfNoEntry: false });
    if (info && (!info.isFile() || info.nlink !== 1)) {
      throw new Error("Expected regular, unlinked SQLite staging files.");
    }
  }
  const db = openDb(file);
  try {
    console.log(JSON.stringify({ ...result, ...applyImport(db, plan) }, null, 2));
  } finally {
    db.close();
  }
}

main().catch((error: unknown) => {
  // Avoid printing paths, SQLite details, mapping values or campaign text.
  const message = error instanceof Error && error.constructor === Error
    && !Object.hasOwn(error, "code") ? error.message : "Import failed. Check export and staging file permissions and format.";
  console.error(message);
  process.exitCode = 1;
});
