// Renders the demo SVGs in this folder to PNG with Playwright (installed by `e2e/`).
// Usage, from the repository root:  node tools/seed-demo/assets/render.mjs
// Browser: DMSP_E2E_BROWSER=msedge (default) or chromium when Playwright's own browser is installed.
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const require = createRequire(join(here, "../../../e2e/package.json"));
const { chromium } = require("playwright");

const channel = process.env.DMSP_E2E_BROWSER === "chromium" ? undefined : process.env.DMSP_E2E_BROWSER || "msedge";
const browser = await chromium.launch({ channel });
try {
  const page = await browser.newPage();
  for (const file of (await readdir(here)).filter(name => name.endsWith(".svg"))) {
    const svg = await readFile(join(here, file), "utf8");
    const [, width, height] = svg.match(/width="(\d+)" height="(\d+)"/) ?? [];
    await page.setViewportSize({ width: Number(width), height: Number(height) });
    await page.setContent(`<html><body style="margin:0">${svg}</body></html>`);
    const target = join(here, file.replace(/\.svg$/, ".png"));
    await page.locator("svg").screenshot({ path: target });
    console.log("wrote", target);
  }
} finally {
  await browser.close();
}
