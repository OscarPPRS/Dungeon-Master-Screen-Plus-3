import { join } from "node:path";
import { buildApp } from "./core/app.js";
import { loadConfig } from "./core/config.js";
import { openDb } from "./db/db.js";

const config = loadConfig();
const db = openDb(join(config.appDataDir, "app.sqlite"));
const app = buildApp({ db, config });

await app.listen({ port: config.port, host: config.host });
console.log(`DM Screen Plus server on http://${config.host}:${config.port} (data: ${config.appDataDir})`);
