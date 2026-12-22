import { randomUUID } from "node:crypto";
import type { Encounter } from "../apps/web/src/features/combat/model.js";
import type { Campaign, Entity } from "@dmsp/shared";
import { api, expect, test, closeOffline, openOffline } from "./harness.js";

type Session = { id: string; version: number; cast?: string[]; combats?: string[]; prep: Record<string, string> };

test("session cast and a linked prepared combat open from the Table session, also offline", async ({ page, request, context }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Cast campaign" }, 201);
  const scope = `/campaigns/${campaign.id}`;
  const mara = await send<Entity>(scope + "/entities", "POST", {
    type: "npc", name: "Mara the ferrywoman", summary: "Knows every crossing", data: {},
  }, 201);
  const ford = await send<Entity>(scope + "/entities", "POST", { type: "location", name: "Old ford", data: { kind: "landmark" } }, 201);
  const goblin = (name: string) => ({ id: randomUUID(), name, initiative: 0, hp: 7, maxHp: 7, dexMod: 2, ref: "creature/goblin|mm" });
  const combat = await send<Encounter>(scope + "/combats", "POST", {
    id: randomUUID(), name: "Ambush at the ford", combatants: [goblin("Goblin 1"), goblin("Goblin 2")],
  }, 201);
  const sessionId = randomUUID();
  await send(scope + "/sessions", "POST", { id: sessionId, name: "Crossing", prep: {
    characters: "", opening: `Meet @[Mara](entity:${mara.id}) at dusk.`, scenes: `Then @[the ambush](combat:${combat.id}).`,
    discoveries: "", locations: "", npcs: "", opposition: "", rewards: "",
  } }, 201);

  await page.goto(`/manage/sessions?campaign=${campaign.id}&session=${sessionId}`);
  const cast = page.getByRole("region", { name: "Likely to appear" });
  await expect(cast.getByText("Mentioned in the notes and not in the cast: Mara the ferrywoman")).toBeVisible();
  await cast.getByRole("button", { name: "Add all mentioned" }).click();
  await expect(cast.getByText("Mara the ferrywoman", { exact: true })).toBeVisible();
  await cast.getByRole("combobox", { name: "Add to the cast" }).fill("Old");
  await cast.getByRole("option", { name: /Old ford/ }).click();
  await expect(cast.getByText("Old ford", { exact: true })).toBeVisible();
  const combats = page.getByRole("region", { name: "Prepared combats" });
  await combats.getByRole("combobox", { name: "Link a combat" }).selectOption(combat.id);
  await combats.getByRole("button", { name: "Link a combat" }).click();
  await expect(combats.getByText("Goblin ×2")).toBeVisible();
  await expect.poll(async () => {
    const saved = await send<Session>(scope + "/sessions/" + sessionId);
    return { cast: saved.cast, combats: saved.combats };
  }).toEqual({ cast: [mara.id, ford.id], combats: [combat.id] });

  await page.goto(`/table/notes?campaign=${campaign.id}&session=${sessionId}`);
  await expect(page.getByRole("heading", { name: "Crossing" })).toBeVisible();
  // Every prep step with notes is on screen at once.
  await expect(page.getByRole("heading", { name: "Opening beat" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Possible scenes" })).toBeVisible();
  const tableCast = page.getByRole("region", { name: "Likely to appear" });
  await expect(tableCast.getByRole("region", { name: "Locations" }).getByRole("link", { name: "Old ford" })).toBeVisible();
  await tableCast.getByRole("link", { name: "Mara the ferrywoman" }).tap();
  const sheet = page.getByRole("dialog", { name: "Mara the ferrywoman" });
  await expect(sheet.getByText("Knows every crossing")).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).tap();
  await expect(sheet).toHaveCount(0);

  // The combat link in the notes opens the tracker on that encounter.
  await expect(page.getByRole("link", { name: "the ambush" })).toHaveAttribute("href",
    `/table/combat?campaign=${campaign.id}&encounter=${combat.id}`);

  // Offline from the prepared snapshot: cast sheets and the prepared combat still open and start.
  await openOffline(page);
  await page.getByRole("button", { name: "Prepare Table app" }).tap();
  await expect(page.getByText("App files verified. Table routes can open offline.")).toBeVisible();
  await page.getByRole("button", { name: "Prepare selected campaign and session" }).tap();
  await expect(page.getByText("Notes are saved on this device.", { exact: false })).toBeVisible();
  await closeOffline(page);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Device offline", { exact: true })).toBeVisible();
  await tableCast.getByRole("link", { name: "Mara the ferrywoman" }).tap();
  await expect(sheet.getByText("Knows every crossing")).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).tap();
  const card = page.getByRole("region", { name: "Prepared combats" }).getByRole("listitem").filter({ hasText: "Ambush at the ford" });
  await expect(card.getByText("Goblin ×2")).toBeVisible();
  await card.getByRole("button", { name: "Start Ambush at the ford" }).tap();
  await expect(page).toHaveURL(new RegExp(`/table/combat\\?.*encounter=${combat.id}`));
  await expect(page.getByRole("status").filter({ hasText: /Round\s*1/ })).toBeVisible();
  await expect(page).not.toHaveURL(/start=1/);
  // Back online, the start made offline reaches the server.
  await context.setOffline(false);
  await expect.poll(async () => {
    const started = await send<Encounter>(scope + "/combats/" + combat.id);
    return { round: started.round, rolled: started.combatants.every(row => row.initiative > 0) };
  }).toEqual({ round: 1, rolled: true });
});

test("@fire in prep notes inserts a 5e spell mention that opens the reference sheet", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Mention campaign" }, 201);
  const sessionId = randomUUID();
  await send(`/campaigns/${campaign.id}/sessions`, "POST", { id: sessionId, name: "Sparks" }, 201);
  await page.goto(`/manage/sessions?campaign=${campaign.id}&session=${sessionId}`);
  const opening = page.getByRole("textbox", { name: "Opening beat" });
  await opening.fill("The cultist casts @fire");
  const books = page.getByRole("region", { name: "Book" });
  await books.getByRole("button", { name: /Fire Bolt/ }).click();
  await expect(opening).toHaveValue("The cultist casts @[Fire Bolt](5e:spell/fire-bolt|phb) ");
  await expect.poll(async () => (await send<Session>(`/campaigns/${campaign.id}/sessions/${sessionId}`)).prep.opening)
    .toBe("The cultist casts @[Fire Bolt](5e:spell/fire-bolt|phb) ");

  await page.goto(`/table/notes?campaign=${campaign.id}&session=${sessionId}`);
  await page.getByRole("link", { name: "Fire Bolt" }).tap();
  const sheet = page.getByRole("dialog", { name: "Fire Bolt" });
  await expect(sheet.getByText("You hurl a mote of fire")).toBeVisible();
  await expect(page).toHaveURL(/\/table\/notes\?/);
  await sheet.getByRole("button", { name: "Close" }).tap();
  await expect(sheet).toHaveCount(0);
});

test("NPC sheet shows its linked stat block and spells picked from the book", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "NPC spells campaign" }, 201);
  const scope = `/campaigns/${campaign.id}`;
  const npc = await send<Entity>(scope + "/entities", "POST", {
    type: "npc", name: "Hedge witch", data: { statsRef: "creature/goblin|mm" },
  }, 201);

  await page.goto(`/manage/world/${npc.id}?campaign=${campaign.id}`);
  const reader = page.getByRole("article");
  await expect(reader.getByText("Nimble Escape")).toBeVisible();
  await reader.getByRole("button", { name: "Edit entry" }).click();
  const spells = reader.getByRole("group", { name: "Spells" });
  await spells.getByRole("searchbox", { name: "Add spell" }).fill("fire");
  await spells.getByRole("button", { name: /Fire Bolt/ }).click();
  await expect(spells.getByText("Fire Bolt", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(async () => (await send<Entity & { data: { spells?: string[] } }>(scope + "/entities/" + npc.id)).data.spells)
    .toEqual(["spell/fire-bolt|phb"]);
  await reader.getByRole("list", { name: "Spells" }).getByRole("link", { name: "Fire Bolt" }).click();
  await expect(page.getByRole("dialog", { name: "Fire Bolt" }).getByText("You hurl a mote of fire")).toBeVisible();
  await page.getByRole("dialog", { name: "Fire Bolt" }).getByRole("button", { name: "Close" }).click();

  // At the table the same sheet opens from the session cast.
  const sessionId = randomUUID();
  const created = await send<Session>(scope + "/sessions", "POST", { id: sessionId, name: "Witching hour" }, 201);
  await send(scope + "/sessions/" + sessionId, "PUT", { ...created, status: "ready", cast: [npc.id] });
  await page.goto(`/table/notes?campaign=${campaign.id}&session=${sessionId}`);
  await page.getByRole("region", { name: "Likely to appear" }).getByRole("link", { name: "Hedge witch" }).tap();
  const sheet = page.getByRole("dialog", { name: "Hedge witch" });
  await expect(sheet.getByText("Nimble Escape")).toBeVisible();
  await sheet.getByRole("link", { name: "Fire Bolt" }).tap();
  await expect(page.getByRole("dialog", { name: "Fire Bolt" }).getByText("You hurl a mote of fire")).toBeVisible();
});
