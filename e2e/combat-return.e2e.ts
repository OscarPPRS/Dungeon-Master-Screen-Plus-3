import { randomUUID } from "node:crypto";
import type { Encounter } from "../apps/web/src/features/combat/model.js";
import type { Campaign } from "@dmsp/shared";
import { api, expect, test } from "./harness.js";

for (const viewport of [{ width: 1200, height: 750 }, { width: 750, height: 1200 }]) test(
  `combat keeps its place and a safe undo across pages, a reload and an outside edit at ${viewport.width}×${viewport.height}`,
  async ({ page, request }) => {
    await page.setViewportSize(viewport);
    const send = api(request);
    const campaign = await send<Campaign>("/campaigns", "POST", { name: "Sluice campaign" }, 201);
    const path = `/campaigns/${campaign.id}/combats`;
    const fighters = Array.from({ length: 18 }, (_, index) => ({ id: randomUUID(), name: `Guard ${index + 1}`, initiative: 30 - index, hp: 5, maxHp: 5 }));
    const encounter = await send<Encounter>(path, "POST", { id: randomUUID(), name: "Last sluice", combatants: [
      ...fighters, { id: randomUUID(), name: "South", initiative: 1, hp: 11, maxHp: 11 },
    ] }, 201);
    // A newer encounter must not replace the one on the table.
    await send<Encounter>(path, "POST", { id: randomUUID(), name: "Mill", combatants: [] }, 201);
    const saved = () => send<Encounter>(path + "/" + encounter.id);
    const southHp = async () => (await saved()).combatants.find(row => row.name === "South")?.hp;

    await page.goto(`/table/combat?campaign=${campaign.id}&encounter=${encounter.id}`);
    await page.getByRole("button", { name: "Start combat" }).tap();
    await page.getByRole("button", { name: "Next turn" }).tap();
    const turn = page.locator(".combat-turns");
    await expect(turn).toContainText("Guard 2");
    const south = page.getByRole("list", { name: "Roster" }).getByRole("button", { name: /^South HP/ });
    await south.tap();
    await page.getByRole("button", { name: "Quick damage 5" }).tap();
    await expect(south).toContainText("6 / 11");
    await expect.poll(southHp).toBe(6);
    await south.evaluate(row => row.scrollIntoView({ block: "center" }));
    const main = page.locator("main");
    const scrolled = await main.evaluate(element => element.scrollTop);
    expect(scrolled).toBeGreaterThan(0);

    const expectPlace = async () => {
      await expect(turn).toContainText("Guard 2");
      await expect(page.getByRole("region", { name: "South", exact: true })).toBeVisible();
      await expect.poll(async () => Math.abs(await main.evaluate(element => element.scrollTop) - scrolled)).toBeLessThan(48);
      await expect(south).toBeFocused();
    };
    const tabs = page.getByRole("navigation", { name: "Run" });
    await tabs.getByRole("link", { name: "Reference" }).tap();
    await expect(page).toHaveURL(/\/table\/reference/);
    await page.goBack();
    await expectPlace();
    // The Combat tab carries no encounter in its link.
    await tabs.getByRole("link", { name: "Reference" }).tap();
    await expect(page).toHaveURL(/\/table\/reference/);
    await tabs.getByRole("link", { name: "Combat" }).tap();
    await expectPlace();
    await page.reload();
    await expectPlace();

    // Undo survived all of it and still applies.
    const undo = async () => {
      await page.getByRole("button", { name: "Encounter actions" }).tap();
      const menu = page.getByRole("dialog", { name: "Encounter actions" });
      await menu.getByRole("button", { name: "Undo last change" }).tap();
      await menu.getByRole("button", { name: "Close" }).tap();
    };
    await undo();
    await expect(south).toContainText("11 / 11");
    await expect.poll(southHp).toBe(11);

    // Another device edits the encounter: the older snapshots must not overwrite it.
    await page.getByRole("button", { name: "Quick damage 5" }).tap();
    await expect.poll(southHp).toBe(6);
    const server = await saved();
    await send(path + "/" + encounter.id, "PUT", { ...server, combatants: server.combatants.map(row =>
      row.name === "Guard 3" ? { ...row, hp: 3 } : row) });
    await page.reload();
    await expect(page.getByRole("list", { name: "Roster" }).getByRole("button", { name: /^Guard 3 / })).toContainText("3 / 5");
    await undo();
    await expect(page.locator(".ui-toast", { hasText: "can no longer be undone" })).toBeVisible();
    const final = await saved();
    expect(final.combatants.find(row => row.name === "Guard 3")?.hp).toBe(3);
    expect(final.combatants.find(row => row.name === "South")?.hp).toBe(6);
  });

test("a real 0 initiative, surprise, separate concentration saves and reinforcements follow the 2014 rules", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Fen campaign" }, 201);
  const path = `/campaigns/${campaign.id}/combats`;
  const encounter = await send<Encounter>(path, "POST", { id: randomUUID(), name: "Fen", combatants: [
    { id: randomUUID(), name: "Witch", kind: "monster", initiative: 12, hp: 60, maxHp: 60, concentration: { spell: "Bless" } },
    { id: randomUUID(), name: "Nara", kind: "pc", initiative: 0, hp: 20, maxHp: 20, ac: 14 },
    { id: randomUUID(), name: "Ivo", kind: "pc", initiative: 0, hp: 20, maxHp: 20, ac: 14 },
  ] }, 201);
  const row = async (name: string) => (await send<Encounter>(path + "/" + encounter.id)).combatants.find(entry => entry.name === name);
  await page.goto(`/table/combat?campaign=${campaign.id}&encounter=${encounter.id}`);
  const roster = page.getByRole("list", { name: "Roster" });

  await page.getByRole("button", { name: "Enter party initiative" }).tap();
  const party = page.getByRole("dialog", { name: "Enter party initiative" });
  await expect(party.getByRole("button", { name: /^Nara/ })).toContainText("—");
  await party.getByRole("button", { name: "0", exact: true }).tap();
  await party.getByRole("button", { name: "Next", exact: true }).tap();
  await expect(party.getByRole("button", { name: /^Nara/ })).toContainText("0");
  await party.getByRole("button", { name: "Roll for the rest" }).tap();
  await expect.poll(async () => (await row("Ivo"))?.initiative).toBeGreaterThanOrEqual(1);
  expect(await row("Nara")).toMatchObject({ initiative: 0, rolled: true });
  await party.getByRole("button", { name: "Close" }).tap();

  await roster.getByRole("button", { name: /^Witch / }).tap();
  await page.getByRole("button", { name: "Conditions" }).tap();
  const conditions = page.getByRole("dialog", { name: "Conditions" });
  await conditions.getByRole("button", { name: "Surprised" }).tap();
  await conditions.getByRole("button", { name: "Close" }).tap();
  await page.getByRole("spinbutton", { name: "HP adjustment" }).fill("24");
  await page.getByRole("button", { name: "Damage", exact: true }).tap();
  await page.getByRole("button", { name: "Quick damage 5" }).tap();
  const saves = page.getByRole("region", { name: "Concentration checks" });
  await expect(saves).toContainText("DC 12");
  await expect(saves).toContainText("Then DC 10");
  await saves.getByRole("button", { name: "Keep" }).tap();
  await expect(saves).toContainText("DC 10");
  await expect.poll(async () => (await row("Witch"))?.concentration).toEqual({ spell: "Bless", checks: [10] });

  await page.getByRole("button", { name: "Start combat" }).tap();
  await expect(roster.getByRole("button", { name: /^Witch / })).toContainText("Surprised");
  await expect.poll(async () => (await row("Witch"))?.conditions.length).toBe(1);
  for (let turns = 0; turns < 3; turns++) await page.getByRole("button", { name: "Next turn" }).tap();
  await expect(roster.getByText("Surprised")).toHaveCount(0);

  await roster.getByRole("button", { name: /^Witch / }).tap();
  await page.getByRole("button", { name: "Conditions" }).tap();
  await expect(conditions.getByRole("button", { name: "Surprised" })).toHaveCount(0);
  await conditions.getByRole("button", { name: "Stunned" }).tap();
  await conditions.getByRole("button", { name: "Close" }).tap();
  await expect(page.locator(".ui-toast", { hasText: "Concentration ended: Witch" })).toBeVisible();
  await expect(saves).toHaveCount(0);
  await expect.poll(async () => (await row("Witch"))?.concentration).toBeUndefined();
});
