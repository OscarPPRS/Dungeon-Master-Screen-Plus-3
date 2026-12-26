import Fastify, { type FastifyInstance } from "fastify";
import { openBookDb, type BookDb } from "@dmsp/data-5e";
import { API_BASE, ROUTES, type HealthResponse } from "@dmsp/shared";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../db/db.js";
import type { Config } from "./config.js";
import { isCrossSiteWrite } from "./cross-site.js";
import { worldRoutes } from "../features/world/routes.js";

export interface AppDeps {
  db: Db;
  config: Config;
  /** Read-only book data shared by every feature; undefined until it is imported. Closed with the app. */
  book?: BookDb;
}

/**
 * Builds the HTTP app. Each feature registers its routes as a Fastify plugin under
 * `API_BASE` + its prefix from `ROUTES`, e.g. `app.register(worldRoutes, { prefix: API_BASE })`.
 */
export function buildApp({ db, config }: Pick<AppDeps, "db" | "config">): FastifyInstance {
  const app = Fastify({ logger: false });
  const bookFile = join(config.appDataDir, "book.sqlite");
  const book = existsSync(bookFile) ? openBookDb(bookFile) : undefined;
  if (book) app.addHook("onClose", async () => { book.close(); });
  const deps: AppDeps = { db, config, book };

  app.addHook("onRequest", async request => {
    if (isCrossSiteWrite(request)) {
      throw Object.assign(new Error("Requests from other sites are not allowed."), { statusCode: 403, code: "cross_site_request" });
    }
  });

  app.setErrorHandler((err: { statusCode?: number; code?: string; message: string }, req, reply) => {
    const status = err.statusCode ?? 500;
    // Unexpected failures can carry local paths or SQL, so their detail stays in the server console.
    if (status === 500) {
      console.error(`${req.method} ${req.routeOptions.url ?? "unknown route"} failed`, err);
      return reply.status(500).send({ error: { code: "internal_error", message: "Internal server error." } });
    }
    reply.status(status).send({ error: { code: err.code ?? "internal_error", message: err.message } });
  });

  app.get(API_BASE + ROUTES.health, async (): Promise<HealthResponse> => ({
    ok: true,
    version: "0.0.0",
    bookDataLoaded: Boolean(book),
  }));

  app.register(worldRoutes, { prefix: API_BASE, db: deps.db });
  app.register(import("../features/map/index.js"), deps);
  app.register(import("../features/reference/index.js"), deps);
  app.register(import("../features/tables/routes.js"), { prefix: API_BASE, db: deps.db });
  app.register(import("../features/combat/index.js"), deps);
  app.register(import("../features/encounters/index.js"), deps);
  app.register(import("../features/generate/world.js"), deps);
  app.register(import("../features/sessions/index.js"), deps);
  app.register(import("../sync/index.js"), deps);
  app.register(import("../features/world-clock/index.js"), deps);
  return app;
}
