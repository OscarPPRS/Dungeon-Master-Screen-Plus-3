import { existsSync } from "node:fs";
import { join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { API_BASE, ROUTES, type HealthResponse } from "@dmsp/shared";
import type { Db } from "../db/db.js";
import type { Config } from "./config.js";
import { worldRoutes } from "../features/world/routes.js";

export interface AppDeps {
  db: Db;
  config: Config;
}

/**
 * Builds the HTTP app. Each feature registers its routes as a Fastify plugin under
 * `API_BASE` + its prefix from `ROUTES`, e.g. `app.register(worldRoutes, { prefix: API_BASE })`.
 */
export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: false });

  app.setErrorHandler((err: { statusCode?: number; code?: string; message: string }, _req, reply) => {
    const status = err.statusCode ?? 500;
    reply.status(status).send({ error: { code: err.code ?? "internal_error", message: err.message } });
  });

  app.get(API_BASE + ROUTES.health, async (): Promise<HealthResponse> => ({
    ok: true,
    version: "0.0.0",
    bookDataLoaded: existsSync(join(deps.config.appDataDir, "book.sqlite")),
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
