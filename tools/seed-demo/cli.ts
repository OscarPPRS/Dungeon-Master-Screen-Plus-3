import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { SeedError, seedDemo } from "./seed.js";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:4317" },
    replace: { type: "boolean", default: false },
    backup: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help) {
  console.log(`Usage: npm run seed:demo -- [--url http://localhost:4317] [--replace] [--backup <path to app.sqlite>]

  --replace  delete an existing "Campaña de ejemplo" (soft delete, like the app) and create it again
  --backup   copy the database first with SQLite's online backup to <its folder>/backups/app-before-demo-<time>.sqlite`);
  process.exit(0);
}

try {
  if (values.backup) {
    const source = resolve(values.backup);
    if (!existsSync(source)) throw new SeedError("Database not found: " + source);
    const folder = join(dirname(source), "backups");
    mkdirSync(folder, { recursive: true });
    const target = join(folder, `app-before-demo-${new Date().toISOString().replace(/[:.]/g, "-")}.sqlite`);
    const { default: Database } = await import("better-sqlite3");
    const db = new Database(source, { readonly: true, fileMustExist: true });
    try {
      await db.backup(target);
    } finally {
      db.close();
    }
    console.log("Backup written to " + target);
  }
  const result = await seedDemo({ url: values.url!, replace: values.replace, log: message => console.log(message) });
  console.log(`Done: campaign ${result.campaignId} with ${result.entries} entries.`);
  console.log(`Open the web app at /manage/map?campaign=${result.campaignId}`);
} catch (error) {
  console.error(error instanceof SeedError ? error.message : error);
  process.exit(1);
}
