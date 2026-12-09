import { existsSync } from "node:fs";
import { join } from "node:path";
import { bookStats, getBookRecord, getResolvedCreature, openBookDb } from "@dmsp/data-5e";
import { API_BASE, BookKind, ROUTES } from "@dmsp/shared";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../../core/app.js";
import { quickReference } from "./quick.js";
import { referenceSearch } from "./search.js";

const SearchQuery = z.object({
  group: z.enum(["name"]).optional(),
  q: z.string().trim().max(256).default(""),
  kind: z.union([z.string(), z.array(z.string())]).optional().transform(value => {
    const values = typeof value === "string" ? [value] : value ?? [];
    return [...new Set(values.flatMap(kinds => kinds.split(",")).map(kind => kind.trim()).filter(Boolean))];
  }).pipe(z.array(BookKind)),
  limit: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(200)).default("25"),
  offset: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().safe().nonnegative()).default("0"),
});
const RecordQuery = z.object({ ref: z.string().min(1).max(512) });
const path = API_BASE + ROUTES.book;

function fail(statusCode: number, code: string, message: string): never {
  throw Object.assign(new Error(message), { statusCode, code });
}

function parse<S extends z.ZodTypeAny>(schema: S, query: unknown): z.output<S> {
  const result = schema.safeParse(query);
  if (!result.success) fail(400, "validation_error", result.error.message);
  return result.data;
}

const referenceRoutes: FastifyPluginAsync<AppDeps> = async (app, { config }) => {
  const file = join(config.appDataDir, "book.sqlite");
  if (!existsSync(file)) {
    for (const route of ["search", "record", "kinds", "quick"]) {
      app.get(`${path}/${route}`, async () => fail(
        503, "book_data_missing", "Book data is missing. Run npm run import:5e --workspace @dmsp/data-5e.",
      ));
    }
    return;
  }

  const db = openBookDb(file);
  app.addHook("onClose", async () => db.close());
  const search = referenceSearch(db);
  const quick = quickReference(db);
  const quickHeadings = new Map(quick.rules.flatMap(link =>
    link.heading ? [[link.heading.toLowerCase(), link.ref] as const] : []));

  app.get(path + "/search", async request => {
    const { q, kind, limit, offset, group } = parse(SearchQuery, request.query);
    const items = search(q, kind, limit + 1, quickHeadings.get(q.toLowerCase()) ?? null, offset, group === "name");
    return { items: items.slice(0, limit), hasMore: items.length > limit };
  });
  app.get(path + "/record", async request => {
    const { ref } = parse(RecordQuery, request.query);
    const record = getBookRecord(db, ref);
    if (!record) fail(404, "not_found", "Book record not found.");
    if (record.kind !== "creature") return record;
    return { ...record, raw: getResolvedCreature(db, ref) ?? record.raw };
  });
  app.get(path + "/kinds", async () => bookStats(db).byKind);
  app.get(path + "/quick", async () => quick);
};

export default referenceRoutes;
