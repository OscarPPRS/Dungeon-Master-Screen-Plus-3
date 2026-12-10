import { randomUUID } from "node:crypto";
import type { Encounter } from "../apps/web/src/features/combat/model.js";
import type { Campaign, Entity } from "@dmsp/shared";
import { api, expect, test } from "./harness.js";

test("Table quick-adds book creatures, campaign monsters and the party with its combat sheet", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Quick add campaign" }, 201);
  const path = `/campaigns/${campaign.id}`;
  await send<Entity>(path + "/entities", "POST", { type: "pc", name: "Nara", data: {
    ac: 15, maxHp: 31, initiativeBonus: 3, speed: "30 ft.", spellSaveDc: 13, saves: { dex: 5, wis: 2 },
    passives: { perception: 14 }, combatNotes: "Resists fire",
  } }, 201);
  const hag = await send<Entity>(path + "/entities", "POST", { type: "monster", name: "Bog hag", data: {
    statblock: { hp: { average: 22, formula: "4d8+4" }, ac: [13], dex: 12, cr: "2" },
  } }, 201);
  const encounter = await send<Encounter>(path + "/combats", "POST", { id: randomUUID(), name: "Fen ambush" }, 201);
  const detail = path + "/combats/" + encounter.id;
  await page.goto(`/table/combat?campaign=${campaign.id}&encounter=${encounter.id}`);

  // Book creature: search, pick a quantity, one tap adds numbered copies with the book's data.
  await page.getByRole("searchbox", { name: "Search creatures" }).fill("goblin");
  const books = page.getByRole("region", { name: "Book creatures" });
  const goblin = books.getByRole("listitem").filter({ hasText: "CR 1/4" }).filter({ hasText: "MM" });
  await expect(goblin).toBeVisible();
  await goblin.getByRole("button", { name: "One more Goblin" }).tap();
  await goblin.getByRole("button", { name: "One more Goblin" }).tap();
  await expect(goblin.locator("output")).toHaveText("3");
  await goblin.getByRole("button", { name: "Add Goblin" }).tap();
  const roster = page.getByRole("list", { name: "Roster" });
  for (const name of ["Goblin 1", "Goblin 2", "Goblin 3"]) await expect(roster.getByRole("button", { name: new RegExp("^" + name + " HP") })).toBeVisible();
  await goblin.getByRole("button", { name: "Add Goblin" }).tap();
  await expect(roster.getByRole("button", { name: /^Goblin 4 HP/ })).toBeVisible();

  // Campaign monster: its own stat block gives HP and AC.
  await page.getByRole("searchbox", { name: "Search creatures" }).fill("bog");
  await page.getByRole("region", { name: "Campaign monsters" }).getByRole("button", { name: "Add Bog hag" }).tap();
  await expect(roster.getByRole("button", { name: /^Bog hag.*HP 22 \/ 22.*AC 13/ })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search creatures" }).fill("");
  await expect(page.getByRole("region", { name: "Already in this encounter" }).getByRole("button", { name: "Add Bog hag" })).toBeVisible();

  // Party: the PC carries its combat sheet; players roll, the DM can fill the rest.
  await page.getByRole("button", { name: "Add party" }).tap();
  const sheet = page.getByRole("dialog", { name: "Enter party initiative" });
  await expect(sheet.getByText("Init. +3")).toBeVisible();
  await sheet.getByRole("button", { name: "Roll for the rest" }).tap();
  await expect.poll(async () => (await send<Encounter>(detail)).combatants.find(row => row.name === "Nara")?.initiative)
    .toBeGreaterThanOrEqual(4);
  await sheet.getByRole("button", { name: "Close" }).tap();
  await roster.getByRole("button", { name: /^Nara HP/ }).tap();
  const card = page.getByRole("region", { name: "Nara", exact: true });
  const pcSheet = card.getByRole("region", { name: "Combat sheet" });
  await expect(pcSheet).toContainText("30 ft.");
  await expect(pcSheet).toContainText("Passive Perception14");
  await expect(pcSheet).toContainText("Dex +5 · Wis +2");
  await expect(pcSheet).toContainText("Resists fire");

  // The book stat block is one tap away from a monster's card.
  await roster.getByRole("button", { name: /^Goblin 1 HP/ }).tap();
  const goblinCard = page.getByRole("region", { name: "Goblin 1", exact: true });
  await goblinCard.getByText("View stat block", { exact: true }).tap();
  await expect(goblinCard.getByRole("link", { name: "Open in Table reference" })).toBeVisible();

  const saved = await send<Encounter>(detail);
  const byName = new Map(saved.combatants.map(row => [row.name, row]));
  expect(byName.get("Goblin 2")).toMatchObject({ kind: "monster", ref: "creature/goblin|mm", xp: 50, defeated: false });
  expect(byName.get("Bog hag")).toMatchObject({ hp: 22, maxHp: 22, ac: 13, xp: 450, dexMod: 1, entityId: hag.id });
  expect(byName.get("Nara")).toMatchObject({ kind: "pc", ac: 15, maxHp: 31, sheet: {
    initiativeBonus: 3, speed: "30 ft.", passivePerception: 14, spellSaveDc: 13, saves: { dex: 5, wis: 2 }, notes: "Resists fire",
  } });
});
