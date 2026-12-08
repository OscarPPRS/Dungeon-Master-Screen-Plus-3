import { resolve } from "node:path";
import { loadEnvFile } from "node:process";
import { importBook } from "./importer.js";

const root = process.env.INIT_CWD ?? process.cwd();
try {
  loadEnvFile(resolve(root, ".env"));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}
const { FIVETOOLS_DATA_DIR, APP_DATA_DIR } = process.env;
if (!FIVETOOLS_DATA_DIR || !APP_DATA_DIR) {
  throw new Error("Set FIVETOOLS_DATA_DIR and APP_DATA_DIR before running import:5e.");
}
const result = importBook({
  dataDir: resolve(root, FIVETOOLS_DATA_DIR),
  appDataDir: resolve(root, APP_DATA_DIR),
});
console.log(JSON.stringify({
  file: result.file, sizeBytes: result.sizeBytes, elapsedMs: Math.round(result.elapsedMs),
  total: result.stats.total, byKind: result.stats.byKind,
}, null, 2));
