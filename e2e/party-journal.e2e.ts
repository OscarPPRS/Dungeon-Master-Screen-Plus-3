import { randomUUID } from "node:crypto";
import type { Campaign, Entity } from "@dmsp/shared";
import { api, expect, test } from "./harness.js";

test("party panel shows every active PC's DM reference and sorts by passive Perception", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Party test" }, 201);
  const entities = `/campaigns/${campaign.id}/entities`;
  await send<Entity>(entities, "POST", { type: "pc", name: "Arwen", data: {
    player: "Lucía", className: "Ranger", level: 5, ac: 15, maxHp: 44, speed: "35 ft", spellSaveDc: 13,
    passives: { perception: 17, insight: 13, investigation: 11 }, saves: { str: 3, dex: 6 },
    languages: ["Common", "Elvish"], combatNotes: "Sharpshooter",
  } }, 201);
  await send<Entity>(entities, "POST", { type: "pc", name: "Bram", data: { ac: 18, passives: { perception: 10 } } }, 201);
  await send<Entity>(entities, "POST", { type: "pc", name: "Retired", data: { active: false } }, 201);

  await page.goto(`/manage/party?campaign=${campaign.id}`);
  const rows = page.locator(".party-table tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Arwen");
  await expect(rows.first()).toContainText("Lucía · Ranger · level 5");
  await expect(rows.first()).toContainText("Dex +6");
  await expect(rows.first()).toContainText("Common, Elvish");
  await expect(rows.first()).toContainText("Sharpshooter");
  await expect(page.getByText("Retired")).toHaveCount(0);

  await page.goto(`/table/party?campaign=${campaign.id}`);
  await expect(page.getByRole("navigation", { name: "Run" }).getByRole("link", { name: "Party" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Passive Perception" }).tap();
  await expect(rows.first()).toContainText("Arwen");
  await page.getByRole("button", { name: "Name", exact: true }).tap();
  await expect(rows.first()).toContainText("Arwen");
  await rows.nth(1).getByRole("link", { name: "Bram" }).tap();
  await expect(page).toHaveURL(/\/table\/world\//);
  expect(await page.locator("main").evaluate(main => main.scrollWidth <= main.clientWidth)).toBe(true);
});

test("Table saves an improvised NPC and loot with provenance, offline too, and the journal finds them", async ({ page, request, context }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Journal test" }, 201);
  const path = `/campaigns/${campaign.id}`;
  const harbor = await send<Entity>(path + "/entities", "POST", { type: "location", name: "Harbor", data: { kind: "district" } }, 201);
  const iria = await send<Entity>(path + "/entities", "POST", { type: "pc", name: "Iria", data: {} }, 201);
  await send(path + "/sessions", "POST", { id: randomUUID(), name: "Earlier session", status: "ready",
    prep: { characters: "", opening: "", scenes: "", discoveries: "- The ferryman hides a map", locations: "", npcs: "", opposition: "", rewards: "" } }, 201);
  const session = await send<{ id: string }>(path + "/sessions", "POST", { id: randomUUID(), name: "Harbor night", status: "ready" }, 201);
  const npcs = () => send<{ items: Entity[] }>(path + "/entities?type=npc").then(page => page.items);

  await page.goto(`/table/notes?campaign=${campaign.id}&session=${session.id}`);
  await expect(page.getByRole("heading", { name: "Harbor night" })).toBeVisible();

  // Improvised NPC: one line and a place, saved to the world and noted in the journal; undo removes both.
  await page.getByRole("button", { name: "Improvised NPC" }).tap();
  await page.getByLabel("Name", { exact: true }).fill("Tomas");
  await page.getByLabel("One line").fill("Dock bully");
  await page.getByRole("button", { name: "Save NPC" }).tap();
  const toast = page.locator(".ui-toast").filter({ hasText: "Tomas saved to the world and the journal." });
  await expect(toast).toBeVisible();
  await expect.poll(async () => (await npcs()).map(npc => npc.name)).toEqual(["Tomas"]);
  await toast.getByRole("button", { name: "Undo" }).tap();
  await expect.poll(async () => (await npcs()).length).toBe(0);
  await expect(page.locator(".session-log").getByText("Tomas")).toHaveCount(0);

  await page.getByRole("button", { name: "Improvised NPC" }).tap();
  await page.getByLabel("Name", { exact: true }).fill("Mara");
  await page.getByLabel("One line").fill("Ferry keeper who owes the guild");
  await page.getByLabel("Where").selectOption({ label: "Harbor" });
  await page.getByRole("button", { name: "Save NPC" }).tap();
  await expect(page.locator(".session-log").getByRole("link", { name: "Mara" })).toBeVisible();
  await expect(page.locator(".session-log").getByRole("link", { name: "Harbor" })).toBeVisible();
  await expect.poll(async () => (await npcs()).map(npc => [npc.name, npc.summary, npc.type === "npc" && npc.data.homeLocationId]))
    .toEqual([["Mara", "Ferry keeper who owes the guild", harbor.id]]);

  const mara = page.locator(".session-log").getByRole("link", { name: "Mara" });
  await mara.tap();
  const sheet = page.getByRole("dialog", { name: "Mara" });
  const resize = sheet.getByRole("button", { name: /^Resize panel width/ });
  const width = () => sheet.evaluate(element => (element as HTMLElement).offsetWidth);
  const originalWidth = await width();
  await resize.press("ArrowLeft");
  await expect.poll(width).toBe(originalWidth + 16);
  await sheet.getByRole("button", { name: "Close", exact: true }).tap();
  await mara.tap();
  await expect.poll(width).toBe(originalWidth + 16);
  await resize.press("Enter");
  await expect.poll(width).toBe(originalWidth);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  // Loot with its source and the PC who took it.
  await page.getByRole("button", { name: "Record loot" }).tap();
  await page.getByLabel("Item").fill("Silver ring");
  await page.getByLabel("Value").fill("25");
  await page.getByLabel("Source").selectOption("location");
  await page.getByLabel("From").selectOption({ label: "Harbor" });
  await page.getByLabel("Received by").selectOption({ label: "Iria" });
  await page.locator(".loot-form").getByRole("button", { name: "Record loot" }).tap();
  const loot = page.locator(".loot-list");
  await expect(loot).toContainText("Silver ring");
  await expect(loot).toContainText("25 gp");
  await expect(loot.getByRole("link", { name: "Iria" })).toBeVisible();
  await expect.poll(async () => (await send<{ loot?: unknown[] }>(path + "/sessions/" + session.id)).loot).toMatchObject([{
    item: "Silver ring", valueCp: 2500, source: "location", sourceId: harbor.id, sourceLabel: "Harbor", recipient: `@[Iria](entity:${iria.id})`,
  }]);

  // Offline: the NPC and the loot wait in the session queue and reach the server on reconnect.
  await page.getByLabel("Offline preparation · Server connected").tap();
  await page.getByRole("button", { name: "Prepare Table app" }).tap();
  await expect(page.getByText("App files verified. Table routes can open offline.")).toBeVisible();
  await page.getByRole("button", { name: "Prepare selected campaign and session" }).tap();
  await expect(page.getByText("Notes are saved on this device.", { exact: false })).toBeVisible();
  await page.locator("details.offline-table-controls > summary").tap();
  await context.setOffline(true);
  await page.getByRole("button", { name: "Improvised NPC" }).tap();
  await page.getByLabel("Name", { exact: true }).fill("Odo");
  await page.getByLabel("One line").fill("Smuggler with a lantern");
  await page.getByRole("button", { name: "Save NPC" }).tap();
  await expect(page.locator(".session-log").getByText("Odo")).toBeVisible();
  await page.getByRole("button", { name: "Record loot" }).tap();
  await page.getByLabel("Item").fill("Lantern of revealing");
  await page.getByLabel("Source").selectOption("other");
  await page.getByLabel("From").fill("Odo's boat");
  await page.locator(".loot-form").getByRole("button", { name: "Record loot" }).tap();
  await expect(page.locator(".loot-list")).toContainText("Lantern of revealing");
  await expect(page.getByText(/change(s)? waiting/i).first()).toBeVisible();
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(async () => (await npcs()).map(npc => npc.name).sort(), { timeout: 15_000 }).toEqual(["Mara", "Odo"]);
  await expect.poll(async () => (await send<{ loot?: { item: string }[] }>(path + "/sessions/" + session.id)).loot?.map(entry => entry.item))
    .toEqual(["Silver ring", "Lantern of revealing"]);

  // Campaign journal: search across sessions with highlights, then the loot ledger with filters.
  await page.getByRole("link", { name: "Campaign journal" }).tap();
  await expect(page).toHaveURL(/\/table\/journal\?/);
  await page.getByRole("searchbox", { name: "Search" }).fill("ferry");
  await expect(page.getByText("Matches: 3 · Sessions: 2")).toBeVisible();
  await expect(page.locator(".journal-results mark").first()).toHaveText(/ferry/i);
  await expect(page.locator(".journal-results").getByRole("link", { name: "Earlier session" })).toBeVisible();
  await page.getByRole("button", { name: "Loot ledger" }).tap();
  const ledger = page.locator(".journal-table tbody tr");
  await expect(ledger).toHaveCount(2);
  await expect(page.getByText("Items: 2 · 25 gp")).toBeVisible();
  await page.getByLabel("Source").selectOption("location");
  await expect(ledger).toHaveCount(1);
  await expect(ledger.first()).toContainText("Harbor");
  await expect(ledger.first().getByRole("link", { name: "Harbor night" })).toBeVisible();
  await page.getByLabel("Source").selectOption("");
  await page.getByLabel("Received by").selectOption("Iria");
  await expect(ledger).toHaveCount(1);
  expect(await page.locator("main").evaluate(main => main.scrollWidth <= main.clientWidth)).toBe(true);
});
