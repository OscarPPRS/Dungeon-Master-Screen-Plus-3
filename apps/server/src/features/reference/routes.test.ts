import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { importBook } from "@dmsp/data-5e";
import { API_BASE, ROUTES } from "@dmsp/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../core/app.js";
import { openDb } from "../../db/db.js";

const bookPath = API_BASE + ROUTES.book;
const fixture = fileURLToPath(new URL("../../../../../packages/data-5e/fixtures", import.meta.url));

function createServer(appDataDir: string) {
  const db = openDb(":memory:");
  const app = buildApp({ db, config: { appDataDir, port: 0, host: "127.0.0.1", fivetoolsDataDir: null } });
  app.addHook("onClose", async () => db.close());
  return app;
}

describe("book reference", () => {
  let appDataDir: string;
  let app: ReturnType<typeof createServer>;

  beforeAll(async () => {
    appDataDir = mkdtempSync(join(tmpdir(), "dmsp-reference-"));
    importBook({ dataDir: fixture, appDataDir, log: () => {} });
    app = createServer(appDataDir);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    if (appDataDir) rmSync(appDataDir, { recursive: true, force: true });
  });

  it("searches multiple kinds with name matches ahead of body matches and returns summaries only", async () => {
    const result = await app.inject(`${bookPath}/search?q=longsword&kind=creature&kind=item,spell`);
    expect(result.statusCode).toBe(200);
    expect(result.json().items.map(({ ref }: { ref: string }) => ref))
      .toEqual(["item/longsword|phb", "creature/hobgoblin|mm"]);
    expect(result.json().items[0]).toEqual({
      ref: "item/longsword|phb", kind: "item", name: "Longsword", source: "PHB",
      facets: expect.objectContaining({ itemType: "M" }),
    });
    const limited = await app.inject(`${bookPath}/search?q=longsword&limit=1`);
    expect(limited.json()).toMatchObject({ items: [{ ref: "item/longsword|phb" }], hasMore: true });
    const next = await app.inject(`${bookPath}/search?q=longsword&limit=1&offset=1`);
    expect(next.json()).toMatchObject({ items: [{ ref: "creature/hobgoblin|mm" }], hasMore: false });
    expect((await app.inject(`${bookPath}/search?offset=-1`)).statusCode).toBe(400);
    expect((await app.inject(`${bookPath}/search?kind=invalid`)).statusCode).toBe(400);
  });

  it("returns a full record with an effective creature stat block", async () => {
    const response = await app.inject(`${bookPath}/record?ref=creature%2Fhobgoblin%7Cmm`);
    expect(response.statusCode).toBe(200);
    const record = response.json();
    expect(record).toMatchObject({
      ref: "creature/hobgoblin|mm", kind: "creature", source: "MM",
      raw: { action: [expect.objectContaining({ name: "Longsword" }), expect.anything()] },
    });
    expect(record.raw._copy).toBeUndefined();
    expect((await app.inject(`${bookPath}/record?ref=creature%2Fmissing%7Cmm`)).statusCode).toBe(404);
  });

  it("lists counts and quick links available in the imported data", async () => {
    const kinds = await app.inject(bookPath + "/kinds");
    const quick = await app.inject(bookPath + "/quick");
    expect(kinds.json()).toEqual({ creature: 2, item: 1, spell: 1, condition: 1, section: 1 });
    expect(quick.json()).toEqual({
      conditions: [{ ref: "condition/prone|phb", name: "Prone" }], rules: [],
    });
  });

  it("returns the import hint on every route if the book database is missing", async () => {
    const missing = createServer(join(appDataDir, "missing"));
    try {
      for (const route of ["search", "record", "kinds", "quick"]) {
        const result = await missing.inject(`${bookPath}/${route}`);
        expect(result.statusCode).toBe(503);
        expect(result.json()).toMatchObject({
          error: {
            code: "book_data_missing",
            message: expect.stringContaining("npm run import:5e --workspace @dmsp/data-5e"),
          },
        });
      }
    } finally {
      await missing.close();
    }
  });
});
