import { resolve } from "node:path";

export interface Config {
  port: number;
  host: string;
  /** Local 5e.tools `data/` folder (outside the repo). */
  fivetoolsDataDir: string | null;
  /** Folder for SQLite databases and campaign assets (outside the repo). */
  appDataDir: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  try {
    process.loadEnvFile(resolve(import.meta.dirname, "../../../../.env"));
  } catch {
    // No .env: fall back to defaults / real environment.
  }
  return {
    port: Number(env.PORT ?? 4317),
    host: env.HOST ?? "0.0.0.0",
    fivetoolsDataDir: env.FIVETOOLS_DATA_DIR ?? null,
    appDataDir: env.APP_DATA_DIR ?? resolve(import.meta.dirname, "../../../../../dmscreen-data"),
  };
}
