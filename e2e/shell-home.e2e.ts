import type { Campaign, Entity } from "@dmsp/shared";
import { api, expect, test } from "./harness.js";

test("campaign home shows the world date, entries and quick add; Table asks before leaving", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Home test campaign" }, 201);
  const scope = `/campaigns/${campaign.id}`;
  await send(scope + "/world/calendar", "POST", { action: "free_date", date: "15 Brumario 1492", version: campaign.version });
  const place = await send<Entity>(scope + "/entities", "POST", { name: "Saltmarsh", type: "location", data: { kind: "settlement" } }, 201);
  const lighthouse = await send<Entity>(scope + "/entities", "POST", { name: "Old Lighthouse", type: "location", parentId: place.id, data: { kind: "building" } }, 201);

  await page.goto(`/manage?campaign=${campaign.id}`);
  await expect(page.getByText("15 Brumario 1492")).toBeVisible();
  await expect(page.getByText("Entries: 2")).toBeVisible();
  const recent = page.getByRole("region", { name: "Recently edited" });
  await expect(recent.getByRole("link", { name: "Old Lighthouse" })).toBeVisible();
  await page.getByRole("link", { name: "New NPC" }).click();
  await expect(page).toHaveURL(/\/manage\/world\?campaign=/);
  await expect(page).not.toHaveURL(/new=/);
  await expect(page.getByRole("heading", { name: "New entry" })).toBeVisible();
  await expect(page.getByRole("button", { name: "NPC", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  // Touch path for re-parenting: Move to… → top level.
  const directory = page.getByRole("region", { name: "World directory" });
  await directory.getByRole("button", { name: "Tree" }).click();
  await directory.getByRole("button", { name: "Move “Old Lighthouse” to…" }).tap();
  await directory.getByRole("button", { name: "Top level (no parent)" }).tap();
  await expect(page.getByText("Moved Old Lighthouse to Top level (no parent)")).toBeVisible();
  await expect.poll(async () => (await send<Entity>(scope + "/entities/" + lighthouse.id)).parentId).toBeNull();

  await page.getByRole("link", { name: "Run", exact: true }).click();
  await expect(page).toHaveURL(/\/table\/home/);
  await expect(page.getByText("15 Brumario 1492")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Choose a mode" })).toHaveCount(0);
  await page.getByRole("button", { name: "More options" }).tap();
  await page.getByRole("button", { name: "Prepare" }).tap();
  const dialog = page.getByRole("dialog", { name: "Leave the table?" });
  await dialog.getByRole("button", { name: "Cancel" }).tap();
  await expect(page).toHaveURL(/\/table\/home/);
  await page.getByRole("button", { name: "More options" }).tap();
  await page.getByRole("button", { name: "Prepare" }).tap();
  await dialog.getByRole("button", { name: "Leave" }).tap();
  await expect(page).toHaveURL(new RegExp(`/manage\\?campaign=${campaign.id}`));
});
