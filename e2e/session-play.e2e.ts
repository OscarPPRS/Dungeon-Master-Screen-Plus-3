import { type Campaign } from "@dmsp/shared";
import { api, expect, test } from "./harness.js";

test("Table sends a generated encounter to combat and persists damage and turn", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Combat test campaign" }, 201);
  await page.goto(`/table/generators/encounters?campaign=${campaign.id}`);
  await page.getByLabel("Number of enemies").fill("2");
  await page.getByRole("checkbox", { name: "Allow creatures from any biome" }).check();
  await page.getByRole("button", { name: "Generate encounter" }).tap();
  const creature = page.getByRole("link", { name: /^(Goblin|Hobgoblin)$/ });
  await expect(creature).toBeVisible();
  const name = await creature.innerText();
  await page.getByLabel("Starting HP per enemy").fill("11");
  await page.getByRole("button", { name: "Send to combat tracker" }).tap();
  await page.getByRole("link", { name: "Open combat tracker" }).tap();
  await expect(page).toHaveURL(/\/table\/combat\?/);

  const first = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: name + " 1", exact: true }) });
  const second = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: name + " 2", exact: true }) });
  await expect(first.getByText("HP 11 / 11")).toBeVisible();
  await expect(second.getByText("HP 11 / 11")).toBeVisible();
  await page.getByRole("button", { name: "Start combat" }).tap();
  await expect(page.getByRole("status").filter({ hasText: "Round 1" })).toBeVisible();
  await first.getByLabel("HP adjustment").fill("3");
  const saved = page.waitForResponse(response => response.request().method() === "PUT" &&
    response.url().includes(`/campaigns/${campaign.id}/combats/`) && response.ok());
  await first.getByRole("button", { name: "Damage", exact: true }).tap();
  await saved;
  await expect(first.getByText("HP 8 / 11")).toBeVisible();
  await page.reload();
  await expect(first.getByText("HP 8 / 11")).toBeVisible();
  await expect(second.getByText("HP 11 / 11")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Round 1" })).toBeVisible();
});

test("prepared session opens in Table and survives reload with the device offline", async ({ page, request, context }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Session test campaign" }, 201);
  await page.goto(`/manage/sessions?campaign=${campaign.id}`);
  await page.getByLabel("Session title").fill("The synthetic bridge");
  await page.getByRole("button", { name: "Create draft" }).click();
  await page.getByLabel("Preparation step").selectOption("opening");
  await page.getByPlaceholder("Write Markdown. Type @ to link a campaign entity.").fill("Cross the **silver bridge**.");
  await page.getByLabel("Preparation status").selectOption("ready");
  await page.getByRole("button", { name: "Save session" }).click();
  await expect(page.getByText("Session saved.")).toBeVisible();
  await page.getByRole("link", { name: "Open at the table" }).click();
  await expect(page.getByRole("heading", { name: "The synthetic bridge" })).toBeVisible();
  await expect(page.getByText("silver bridge", { exact: true })).toBeVisible();

  await page.getByText("Offline preparation", { exact: false }).filter({ hasText: "Server connected" }).and(page.locator("summary")).tap();
  await page.getByRole("button", { name: "Prepare Table app" }).tap();
  await expect(page.getByText("App files verified. Table routes can open offline.")).toBeVisible();
  await page.getByRole("button", { name: "Prepare selected campaign and session" }).tap();
  await expect(page.getByText("Notes for this selection are saved on this device.", { exact: false })).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Device offline", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "The synthetic bridge" })).toBeVisible();
  await expect(page.getByText("silver bridge", { exact: true })).toBeVisible();
});
