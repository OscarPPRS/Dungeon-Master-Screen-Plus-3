import type { Locator, Page } from "@playwright/test";
import type { Campaign, Entity } from "@dmsp/shared";
import { api, expect, test } from "./harness.js";

async function dragOnto(page: Page, source: Locator, target: Locator, drop = true) {
  // Keep both rows away from the edges, where dragging auto-scrolls.
  await target.evaluate(element => element.scrollIntoView({ block: "center" }));
  const from = (await source.boundingBox())!;
  const to = (await target.boundingBox())!;
  await page.mouse.move(from.x + from.width / 3, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 3 + 12, from.y + from.height / 2 + 12, { steps: 3 });
  await page.mouse.move(to.x + to.width / 3, to.y + to.height / 2, { steps: 8 });
  if (drop) await page.mouse.up();
}

test("campaign tree expands, filters and re-parents an NPC by drag with undo", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Tree test campaign" }, 201);
  const scope = `/campaigns/${campaign.id}/entities`;
  const create = (body: object) => send<Entity>(scope, "POST", body, 201);
  const coast = await create({ type: "location", name: "Coast", data: { kind: "region" } });
  const harbor = await create({ type: "location", name: "Harbor", parentId: coast.id, data: { kind: "settlement" } });
  const inn = await create({ type: "location", name: "Inn", parentId: harbor.id, data: { kind: "building" } });
  const hills = await create({ type: "location", name: "Hills", data: { kind: "region" } });
  const mill = await create({ type: "location", name: "Mill", parentId: hills.id, data: { kind: "settlement" } });
  const mara = await create({ type: "npc", name: "Mara", parentId: harbor.id, data: { homeLocationId: harbor.id } });
  await create({ type: "item", name: "Brass lantern", data: { holderId: mara.id } });
  await create({ type: "document", name: "Loose note", data: {} });

  await page.goto(`/manage/tree?campaign=${campaign.id}`);
  const tree = page.getByRole("tree", { name: "Campaign tree" });
  const row = (name: string) => tree.getByRole("treeitem", { name: new RegExp("^" + name) });

  // First visit: the world and its top-level places are open; deeper places stay closed.
  await expect(row("World")).toHaveAttribute("aria-expanded", "true");
  await expect(row("Harbor")).toHaveAttribute("aria-expanded", "false");
  await expect(row("Inn")).toHaveCount(0);
  await expect(row("Unplaced")).toBeVisible();

  // Expand with the keyboard and the state survives a reload.
  await row("Harbor").focus();
  await page.keyboard.press("ArrowRight");
  await expect(row("Inn")).toBeVisible();
  await expect(row("Mara")).toHaveAttribute("aria-level", "4");
  await page.reload();
  await expect(row("Inn")).toBeVisible();
  await page.getByRole("button", { name: "Collapse all" }).click();
  await expect(row("Coast")).toHaveCount(0);
  await page.getByRole("button", { name: "Expand all" }).click();
  await expect(row("Brass lantern")).toBeVisible();
  await page.getByRole("button", { name: "Collapse all" }).click();

  // Search keeps the ancestors of a match visible and highlights it.
  await page.getByRole("searchbox", { name: "Filter the tree" }).fill("lant");
  await expect(page.getByRole("status").filter({ hasText: "1 matches" })).toHaveCount(1);
  await expect(row("Brass lantern").locator("mark")).toHaveText("lant");
  for (const name of ["World", "Coast", "Harbor", "Mara"]) await expect(row(name)).toBeVisible();
  await expect(row("Hills")).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Filter the tree" }).fill("");
  await page.getByRole("button", { name: "Expand all" }).click();

  // A place can't go inside its own descendant.
  await dragOnto(page, row("Coast"), row("Inn"), false);
  await expect(page.getByRole("status").filter({ hasText: "It can't go there" })).toBeVisible();
  await page.mouse.up();
  await expect(row("Coast")).toHaveAttribute("aria-level", "2");

  // Drag Mara onto the Mill: her home and (matching) current location change, then undo restores both.
  await dragOnto(page, row("Mara"), row("Mill"));
  await expect(page.getByText("Moved Mara to Mill")).toBeVisible();
  await expect.poll(async () => {
    const saved = await send<Entity>(`${scope}/${mara.id}`);
    return saved.type === "npc" && [saved.data.homeLocationId, saved.parentId];
  }).toEqual([mill.id, mill.id]);
  const millRow = await row("Mill").evaluate(element => element.getAttribute("aria-level"));
  await expect(row("Mara")).toHaveAttribute("aria-level", String(Number(millRow) + 1));

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => {
    const saved = await send<Entity>(`${scope}/${mara.id}`);
    return saved.type === "npc" && [saved.data.homeLocationId, saved.parentId];
  }).toEqual([harbor.id, harbor.id]);
  await expect(row("Mara")).toHaveAttribute("aria-level", "4");

  // Enter opens the entity sheet; "Move to…" there is the non-drag path.
  await row("Mara").focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Mara" });
  await sheet.getByRole("button", { name: "Move to…" }).click();
  const picker = page.getByRole("dialog", { name: "Move “Mara” to…" });
  await picker.getByRole("searchbox").fill("inn");
  await picker.getByRole("button", { name: /^Inn/ }).click();
  await expect.poll(async () => {
    const saved = await send<Entity>(`${scope}/${mara.id}`);
    return saved.type === "npc" && saved.data.homeLocationId;
  }).toBe(inn.id);
});
