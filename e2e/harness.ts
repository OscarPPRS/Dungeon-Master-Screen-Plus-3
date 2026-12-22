import { test as base, expect, type APIRequestContext, type Page } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, preview } from "vite";
import { importBook } from "@dmsp/data-5e";
import { API_BASE } from "@dmsp/shared";
import { buildApp } from "../apps/server/src/core/app.js";
import { openDb } from "../apps/server/src/db/db.js";
import webConfig from "../apps/web/vite.config.js";

const host = "127.0.0.1";
const repo = fileURLToPath(new URL("../", import.meta.url));

export const test = base.extend<{}, { origin: string }>({
  origin: [async ({}, use) => {
    const appDataDir = await mkdtemp(join(tmpdir(), "dmsp-e2e-"));
    let db: ReturnType<typeof openDb> | undefined;
    let app: ReturnType<typeof buildApp> | undefined;
    let web: Awaited<ReturnType<typeof preview>> | undefined;
    try {
      importBook({ dataDir: join(repo, "packages/data-5e/fixtures"), appDataDir, log: () => {} });
      db = openDb(":memory:");
      app = buildApp({ db, config: { host, port: 0, fivetoolsDataDir: null, appDataDir } });
      const apiOrigin = await app.listen({ host, port: 0 });
      const outDir = join(appDataDir, "web");
      const config = {
        root: join(repo, "apps/web"),
        configFile: false as const,
        plugins: webConfig.plugins,
        envFile: false as const,
        logLevel: "error" as const,
        build: { outDir },
      };
      await build(config);
      web = await preview({
        ...config,
        preview: { host, port: 0, strictPort: true, proxy: { "/api": apiOrigin } },
      });
      const address = web.httpServer.address();
      if (!address || typeof address === "string" || address.address !== host || !address.port) {
        throw new Error("Expected an ephemeral loopback web listener");
      }
      await use(`http://${host}:${address.port}`);
    } finally {
      try {
        try {
          if (web) await web.close();
        } finally {
          await app?.close();
        }
      } finally {
        db?.close();
        // Only remove the directory returned by mkdtemp under the OS temp root.
        if (dirname(resolve(appDataDir)) === resolve(tmpdir()) &&
            basename(appDataDir).startsWith("dmsp-e2e-")) {
          await rm(appDataDir, { recursive: true, force: true });
        }
      }
    }
  }, { scope: "worker", timeout: 120_000 }],
  baseURL: async ({ origin }, use) => use(origin),
});

export { expect };

export function api(request: APIRequestContext) {
  return async <T>(path: string, method = "GET", data?: object, status = 200): Promise<T> => {
    const response = await request.fetch(API_BASE + path, { method, data });
    const body = await response.text();
    expect(response.status(), `${method} ${path}: ${body}`).toBe(status);
    return JSON.parse(body);
  };
}

/** Opens "Offline preparation" from the Table menu; `close` leaves the page usable again. */
export async function openOffline(page: Page) {
  await page.getByRole("button", { name: "More options" }).tap();
  await page.getByRole("button", { name: "Offline preparation" }).tap();
}

export async function closeOffline(page: Page) {
  await page.getByRole("dialog", { name: "Offline preparation" }).getByRole("button", { name: "Close" }).tap();
}
