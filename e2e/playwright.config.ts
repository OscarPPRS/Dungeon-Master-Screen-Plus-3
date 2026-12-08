import { defineConfig, devices } from "@playwright/test";

const channel = process.env.DMSP_E2E_BROWSER || undefined;

export default defineConfig({
  testDir: ".",
  testMatch: "*.e2e.ts",
  workers: 1,
  use: {
    ...devices["Desktop Chrome"],
    channel,
    viewport: { width: 1200, height: 750 },
    deviceScaleFactor: 1.6,
    hasTouch: true,
    trace: "retain-on-failure",
  },
});
