import { importBook } from "@dmsp/data-5e";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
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
    expect(res.json()).toMatchObject({ ok: true, bookDataLoaded: false });
  });

  it("reports the imported book data and closes its connection with the app", async () => {
    const appDataDir = mkdtempSync(join(tmpdir(), "dmsp-core-"));
    try {
      importBook({ dataDir: fileURLToPath(new URL("../../../../packages/data-5e/fixtures", import.meta.url)), appDataDir, log: () => {} });
      const app = buildApp({ db: openDb(":memory:"), config: { ...config, appDataDir } });
      expect((await app.inject("/api/v1/health")).json()).toMatchObject({ bookDataLoaded: true });
      await app.close();
    } finally {
      rmSync(appDataDir, { recursive: true }); // Fails on Windows while a connection is open.
    }
  });

  it("keeps the detail of unexpected errors out of the response", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = buildApp({ db: openDb(":memory:"), config });
    app.get("/broken", async () => { throw Object.assign(new Error("no such file: secret-folder"), { code: "ENOENT" }); });
    app.get("/unavailable", async () => { throw Object.assign(new Error("Try later."), { statusCode: 503, code: "try_later" }); });
    const broken = await app.inject("/broken");
    expect(broken.statusCode).toBe(500);
    expect(broken.json()).toEqual({ error: { code: "internal_error", message: "Internal server error." } });
    expect(log).toHaveBeenCalledWith("GET /broken failed", expect.objectContaining({ message: "no such file: secret-folder" }));
    expect((await app.inject("/unavailable")).json()).toEqual({ error: { code: "try_later", message: "Try later." } });
    log.mockRestore();
  });

  it("rejects writes sent by other sites and accepts the app behind any proxy", async () => {
    const app = buildApp({ db: openDb(":memory:"), config });
    const send = async (headers: Record<string, string>, method: "GET" | "POST" | "PUT" = "POST") => (await app.inject({
      method, url: "/api/v1/campaigns", headers: { host: "localhost:1234", ...headers },
      ...(method === "GET" ? {} : { payload: JSON.stringify({ name: "Test" }) }),
    })).statusCode;
    const json = { "content-type": "application/json" };
    const form = { "content-type": "multipart/form-data; boundary=x" };
    const page = { origin: "https://table.example" };
    // The public origin never matches the internal Host; the browser itself says it is the same site.
    expect(await send({ ...page, ...json, "sec-fetch-site": "same-origin" })).toBe(201);
    for (const site of ["cross-site", "same-site"]) {
      expect(await send({ ...page, ...form, "sec-fetch-site": site })).toBe(403);
      expect(await send({ ...page, ...json, "sec-fetch-site": site })).toBe(403);
      expect(await send({ ...page, "sec-fetch-site": site }, "GET")).toBe(200);
    }
    // Plain HTTP on the home network: no Sec-Fetch-Site.
    expect(await send({ ...page, ...json })).toBe(201);
    expect(await send({ ...page, ...form })).toBe(403);
    expect(await send({ origin: "null", "content-type": "text/plain" })).toBe(403);
    expect(await send({ ...page, ...form, "x-dmsp-client": "web" })).not.toBe(403);
    // Scripts send neither.
    expect(await send(json)).toBe(201);
  });
});
