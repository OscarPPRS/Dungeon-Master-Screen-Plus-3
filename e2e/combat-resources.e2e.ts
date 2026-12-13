import { randomUUID } from "node:crypto";
import type { Encounter } from "../apps/web/src/features/combat/model.js";
import type { Campaign, Entity } from "@dmsp/shared";
import { api, expect, test } from "./harness.js";

test("Table combat: group initiative, limited abilities, sides, reskins, bloodied state and reinforcements", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Ash campaign" }, 201);
  const path = `/campaigns/${campaign.id}`;
  await send<Entity>(path + "/entities", "POST", { type: "pc", name: "Nara", data: { ac: 15, maxHp: 20, level: 5 } }, 201);
  // Synthetic stat block in 5e.tools shape (no book text).
  await send<Entity>(path + "/entities", "POST", { type: "monster", name: "Ash drake", data: { statblock: {
    hp: { average: 30, formula: "4d10+8" }, ac: [14], dex: 10, cr: "2",
    trait: [{ name: "Stubborn (2/Day)" }],
    action: [{ name: "Bite" }, { name: "Fire Breath {@recharge 5}" }],
    spellcasting: [{ name: "Spellcasting", spells: { "1": { slots: 2, spells: [] } } }],
  } } }, 201);
  const encounter = await send<Encounter>(path + "/combats", "POST", { id: randomUUID(), name: "Ash fields" }, 201);
  const detail = path + "/combats/" + encounter.id;
  await page.goto(`/table/combat?campaign=${campaign.id}&encounter=${encounter.id}`);
  const saved = () => send<Encounter>(detail);
  const byName = async (name: string) => (await saved()).combatants.find(row => row.name === name);

  // Two drakes with one group initiative.
  const search = page.getByRole("searchbox", { name: "Search creatures" });
  await search.fill("ash");
  await page.getByRole("button", { name: "Group initiative" }).tap();
  const drake = page.getByRole("region", { name: "Campaign monsters" }).getByRole("listitem").filter({ hasText: "Ash drake" });
  await drake.getByRole("button", { name: "One more Ash drake" }).tap();
  await drake.getByRole("button", { name: "Add Ash drake" }).tap();
  const roster = page.getByRole("list", { name: "Roster" });
  // The fighter button, not the initiative score ("Name · Initiative N").
  const fighter = (name: string, rest = "") => roster.getByRole("button", { name: new RegExp("^" + name + " (?!·)" + rest) });
  await expect(fighter("Ash drake 2")).toBeVisible();
  await expect.poll(async () => Boolean(await byName("Ash drake 1") && await byName("Ash drake 2"))).toBe(true);
  const [first, second] = [await byName("Ash drake 1"), await byName("Ash drake 2")];
  expect(first?.group).toBeTruthy();
  expect(second).toMatchObject({ group: first?.group, initiative: first?.initiative });
  expect(first?.resources).toEqual([
    { id: "r0", name: "Stubborn", kind: "uses", max: 2, used: 0 },
    { id: "r1", name: "Fire Breath", kind: "recharge", max: 1, used: 0, recharge: 5 },
    { id: "r2", name: "Spellcasting", kind: "slot", level: 1, max: 2, used: 0 },
  ]);

  // A goblin prepared as a reinforcement stays out of the order.
  await page.getByRole("button", { name: "Group initiative" }).tap();
  await page.getByRole("button", { name: "As reinforcements" }).tap();
  await search.fill("goblin");
  const goblin = page.getByRole("region", { name: "Book creatures" }).getByRole("listitem").filter({ hasText: "CR 1/4" }).first();
  await goblin.getByRole("button", { name: "Add Goblin" }).tap();
  const reinforcements = page.getByRole("region", { name: "Reinforcements (waiting)" });
  await expect(reinforcements.getByRole("button", { name: "Enter Goblin" })).toBeVisible();
  await expect(fighter("Goblin")).toHaveCount(0);
  await expect.poll(() => byName("Goblin")).toMatchObject({ waiting: true, dexMod: 2 });

  await page.getByRole("button", { name: "Add party" }).tap();
  await page.getByRole("dialog", { name: "Enter party initiative" }).getByRole("button", { name: "Close" }).tap();
  // Level 5 party of one against two CR 2 drakes and the waiting goblin: 950 XP × 2.5 (three, party under three).
  await expect(page.getByText("Deadly · 2375 adjusted XP (enemies only)")).toBeVisible();

  // Limited abilities: spend the breath, then roll for it; spend a slot.
  await fighter("Ash drake 1").tap();
  const card = page.getByRole("region", { name: "Ash drake 1", exact: true });
  const abilities = card.getByRole("region", { name: "Limited abilities" });
  await abilities.getByRole("button", { name: /Fire Breath · Recharge 5–6 · Available/ }).tap();
  await expect(abilities.getByRole("button", { name: /Fire Breath · Recharge 5–6 · Used/ })).toBeVisible();
  await expect.poll(async () => (await byName("Ash drake 1"))?.resources?.[1]?.used).toBe(1);
  await abilities.getByRole("button", { name: "Roll d6 for Fire Breath" }).tap();
  await expect.poll(async () => (await byName("Ash drake 1"))?.resources?.[1]?.lastRoll).toBeGreaterThanOrEqual(1);
  await abilities.getByRole("group", { name: "Level 1 slots" }).getByRole("button", { name: "1" }).tap();
  await expect.poll(async () => (await byName("Ash drake 1"))?.resources?.[2]?.used).toBe(1);

  // Allies leave the difficulty budget.
  await fighter("Ash drake 2").tap();
  const secondCard = page.getByRole("region", { name: "Ash drake 2", exact: true });
  await secondCard.getByRole("group", { name: "Side" }).getByRole("button", { name: "Ally" }).tap();
  await expect(fighter("Ash drake 2", ".*Ally")).toBeVisible();
  await expect(page.getByText("Hard · 1000 adjusted XP (enemies only)")).toBeVisible();
  await expect.poll(() => byName("Ash drake 2")).toMatchObject({ side: "ally" });

  // Quick reskin inside the encounter.
  await fighter("Ash drake 1").tap();
  await card.getByText("Edit combatant", { exact: true }).tap();
  await card.getByRole("button", { name: "Edit name, AC, HP and note" }).tap();
  const sheet = page.getByRole("dialog", { name: "Edit name, AC, HP and note" });
  await sheet.getByLabel("Name", { exact: true }).fill("Cinder wyrm");
  await sheet.getByLabel("AC", { exact: true }).fill("16");
  await sheet.getByLabel("Maximum HP").fill("40");
  await sheet.getByLabel("Note").fill("Smells of sulfur");
  await sheet.getByRole("button", { name: "Set HP" }).tap();
  await expect(fighter("Cinder wyrm", ".*Smells of sulfur.*AC 16")).toBeVisible();
  await expect.poll(() => byName("Cinder wyrm")).toMatchObject({ maxHp: 40, hp: 30, ac: 16, note: "Smells of sulfur", entityId: first?.entityId });

  // Bloodied at half HP.
  await page.getByRole("spinbutton", { name: "HP adjustment" }).fill("10");
  await page.getByRole("button", { name: "Damage", exact: true }).tap();
  const wyrm = roster.getByRole("listitem").filter({ hasText: "Cinder wyrm" });
  await expect(wyrm).toHaveAttribute("data-hp-state", "bloodied");
  await expect(wyrm.getByText("Bloodied")).toBeVisible();

  // Start, then the reinforcement enters with a rolled initiative.
  await page.getByRole("button", { name: /^Start/ }).tap();
  await reinforcements.getByRole("button", { name: "Enter Goblin" }).tap();
  await expect(fighter("Goblin")).toBeVisible();
  await expect(reinforcements).toHaveCount(0);
  await expect.poll(async () => {
    const row = await byName("Goblin");
    return row ? Boolean(row.waiting) : null;
  }).toBe(false);
  const entered = await byName("Goblin");
  expect(entered?.waiting).toBeUndefined();
  expect(entered?.initiative).toBeGreaterThanOrEqual(3);
});
