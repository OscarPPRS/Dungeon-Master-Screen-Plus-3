import { describe, expect, it } from "vitest";
import { openDb } from "../db/db.js";
import { MIGRATIONS } from "../db/migrations.js";
import { buildApp } from "./app.js";

const config = { port: 0, host: "127.0.0.1", fivetoolsDataDir: null, appDataDir: "" };

describe("server core", () => {
  it("applies all migrations", () => {
    const db = openDb(":memory:");
    expect(db.pragma("user_version", { simple: true })).toBe(MIGRATIONS.length);
  });

  it("answers health", async () => {
    const app = buildApp({ db: openDb(":memory:"), config });
    const res = await app.inject({ method: "GET", url: "/api/v1/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true });
  });
});
