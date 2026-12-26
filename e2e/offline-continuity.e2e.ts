import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import type { Campaign, Entity } from "@dmsp/shared";
import type { Encounter } from "../apps/web/src/features/combat/model.js";
import type { Session } from "../apps/web/src/features/sessions/SessionsPage.js";
import { api, closeOffline, expect, openOffline, test } from "./harness.js";

const prep = {
  characters: "", opening: "Rain over the **sluice gate**.", scenes: "", discoveries: "", locations: "",
  npcs: "", opposition: "", rewards: "",
};

async function prepareCampaign(page: Page, button: string) {
  await page.getByRole("button", { name: button, exact: true }).tap();
  await expect(page.getByText("Notes are saved on this device.", { exact: false })).toBeVisible();
  await closeOffline(page);
}

test("the installed app resumes prepared play offline and syncs edits made before an immediate reload", async ({ page, request, context }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Weir valley" }, 201);
  const other = await send<Campaign>("/campaigns", "POST", { name: "Older campaign" }, 201);
  await send<Entity>(`/campaigns/${campaign.id}/entities`, "POST", { type: "npc", name: "Elena the ferrywoman", summary: "Knows every lock", data: {} }, 201);
  const sessions = `/campaigns/${campaign.id}/sessions`;
  const session = await send<Session>(sessions, "POST", { id: randomUUID(), name: "The last sluice", status: "ready", prep }, 201);
  const combats = `/campaigns/${campaign.id}/combats`;
  const [helper, varo] = [["Helper", 11, 8], ["Varo", 22, 17]].map(([name, hp, initiative]) => ({
    id: randomUUID(), name: String(name), hp: Number(hp), maxHp: Number(hp), initiative: Number(initiative), conditions: [],
  }));
  const created = await send<Encounter>(combats, "POST", { id: randomUUID(), name: "Sluice gate", combatants: [helper, varo] }, 201);
  await send<Encounter>(combats + "/" + created.id, "PUT", {
    version: 0, name: created.name, round: 2, activeId: varo!.id, acted: [], finished: false, combatants: [helper, varo],
  });

  await page.goto(`/table/notes?campaign=${other.id}`);
  await openOffline(page);
  await page.getByRole("button", { name: "Prepare Table app" }).tap();
  await expect(page.getByText("App files verified. Table routes can open offline.")).toBeVisible();
  await prepareCampaign(page, "Prepare selected campaign");
  await page.goto(`/table/notes?campaign=${campaign.id}&session=${session.id}`);
  await expect(page.getByRole("heading", { name: "The last sluice" })).toBeVisible();
  await openOffline(page);
  await prepareCampaign(page, "Prepare selected campaign and session");
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  // Airplane mode, then the installed app's start address with no campaign chosen on this device.
  await context.setOffline(true);
  await page.evaluate(() => localStorage.removeItem("dmsp.campaignId"));
  await page.goto("/table/");
  await expect(page).toHaveURL(/\/table\/home/);
  await expect(page.getByRole("heading", { name: "Saved on this device" })).toBeVisible();
  await expect(page.locator("main").getByRole("link", { name: "Older campaign" })).toBeVisible();
  await page.locator("main").getByRole("link", { name: "Weir valley" }).tap();
  await page.getByRole("link", { name: "Sluice gate, round 2" }).tap();
  await expect(page).toHaveURL(/\/table\/combat\?/);
  await page.getByRole("button", { name: "Damage", exact: true }).tap();
  await expect(page.getByRole("button", { name: /^Varo .*HP 21 \/ 22/ })).toBeVisible();

  // A quick note reaches the session without leaving the fight.
  const note = "The boatman joins at dawn";
  await page.getByRole("button", { name: "Quick note" }).tap();
  const dialog = page.getByRole("dialog", { name: "Quick note" });
  const noteBox = dialog.getByRole("textbox", { name: "Note for The last sluice" });
  await noteBox.fill(note);
  // Combat does not load the World styles: the field must fill the dialog on its own.
  expect((await noteBox.boundingBox())!.width).toBeGreaterThan((await dialog.boundingBox())!.width * 0.8);
  await dialog.getByRole("button", { name: "Cancel" }).tap();
  await page.getByRole("button", { name: "Quick note" }).tap();
  await dialog.getByRole("button", { name: "Add note" }).tap();
  await expect(page.locator(".ui-toast").filter({ hasText: "Added to The last sluice" })).toBeVisible();
  await expect(page).toHaveURL(/\/table\/combat\?/);
  await page.reload();
  await expect(page.getByRole("button", { name: /^Varo .*HP 21 \/ 22/ })).toBeVisible();

  // World entries come from the saved copy, and the changes still waiting are listed in the offline panel.
  await page.goto(`/table/world?campaign=${campaign.id}`);
  const directorySearch = page.getByRole("searchbox", { name: "Search" });
  await directorySearch.fill("nobody");
  await expect(page.getByRole("link", { name: "Elena the ferrywoman" })).toHaveCount(0);
  await directorySearch.fill("FERRY");
  await expect(page).toHaveURL(/q=FERRY/);
  await page.getByRole("link", { name: "Elena the ferrywoman" }).tap();
  await expect(page.locator("main").getByText("Knows every lock")).toBeVisible();
  await page.getByRole("button", { name: "Device offline" }).tap();
  await expect(page.getByRole("heading", { name: "2 changes waiting to sync" })).toBeVisible();
  await closeOffline(page);

  await context.setOffline(false);
  await expect.poll(async () => (await send<Encounter>(combats + "/" + created.id)).combatants.map(row => row.hp), { timeout: 20_000 })
    .toEqual([11, 21]);
  await expect.poll(async () => (await send<Session>(sessions + "/" + session.id)).log?.map(entry => entry.text), { timeout: 20_000 })
    .toEqual([note]);
});

test("the Table root opens Home when the server is unreachable and nothing is saved", async ({ page }) => {
  await page.route("**/api/**", route => route.abort("connectionrefused"));
  await page.goto("/table/");
  await expect(page).toHaveURL(/\/table\/home/);
  await expect(page.getByText("Server unreachable", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No campaign is saved on this device." })).toBeVisible();
});

test("a note whose save response is lost is kept once", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Lost response" }, 201);
  const path = `/campaigns/${campaign.id}/sessions`;
  const session = await send<Session>(path, "POST", { id: randomUUID(), name: "Night at the weir", status: "ready", prep }, 201);
  await page.goto(`/table/notes?campaign=${campaign.id}&session=${session.id}`);
  await expect(page.getByRole("heading", { name: "Night at the weir" })).toBeVisible();

  // The first PUT reaches the server; the tablet never sees the answer.
  let puts = 0;
  await page.route(`**/api/v1${path}/${session.id}`, async route => {
    if (route.request().method() !== "PUT" || puts++) return route.continue();
    await route.fetch();
    await route.abort("connectionreset");
  });
  const note = "Tem asks for the keys";
  await page.getByRole("textbox", { name: "Add note" }).fill(note);
  await page.getByRole("button", { name: "Add note" }).tap();
  await expect.poll(() => puts, { timeout: 20_000 }).toBeGreaterThan(1);
  await expect(page.getByText("1 change waiting to sync")).toHaveCount(0);
  expect((await send<Session>(path + "/" + session.id)).log?.map(entry => entry.text)).toEqual([note]);
  await page.reload();
  await expect(page.locator(".session-log").getByText(note)).toHaveCount(1);
});

test("an update of the app keeps and sends the notes a tablet had not synced", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Upgraded tablet" }, 201);
  const path = `/campaigns/${campaign.id}/sessions`;
  const session = await send<Session>(path, "POST", { id: randomUUID(), name: "Before the update", status: "ready", prep }, 201);
  const note = "Written before the update";

  // The database exactly as the previous version of the app left it.
  await page.goto("/table.webmanifest");
  await page.evaluate(async ({ campaign, session, note }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("dmsp-campaign-sync", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("campaigns");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const key = "sessions/" + session.id;
    const tx = db.transaction("campaigns", "readwrite");
    tx.objectStore("campaigns").put({
      generation: 0, nextOperation: 2, pending: [],
      records: { ["campaigns/" + campaign.id]: { table: "campaigns", record: campaign }, [key]: { table: "sessions", record: session } },
      live: { [key]: { table: "sessions", create: false, revision: 1, base: session, record: {
        ...session, updatedAt: new Date().toISOString(), log: [{ id: crypto.randomUUID(), at: new Date().toISOString(), text: note }],
      } } },
    }, campaign.id);
    await new Promise(resolve => { tx.oncomplete = resolve; });
    db.close();
  }, { campaign, session, note });

  await page.goto(`/table/notes?campaign=${campaign.id}&session=${session.id}`);
  await expect(page.locator(".session-log").getByText(note)).toBeVisible();
  await expect.poll(async () => (await send<Session>(path + "/" + session.id)).log?.map(entry => entry.text)).toEqual([note]);
});

test("a fight edited here after being deleted elsewhere can be saved as a new one", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Deleted fight" }, 201);
  const path = `/campaigns/${campaign.id}/combats`;
  const encounter = await send<Encounter>(path, "POST", { id: randomUUID(), name: "Toll bridge", combatants: [
    { id: randomUUID(), name: "Guard", hp: 9, maxHp: 9, initiative: 5, conditions: [] }] }, 201);
  await page.goto(`/table/combat?campaign=${campaign.id}&encounter=${encounter.id}`);
  await expect(page.getByRole("button", { name: /^Guard .*HP 9 \/ 9/ })).toBeVisible();
  await send(path + "/" + encounter.id + "?version=0", "DELETE");
  await page.getByRole("button", { name: "Damage", exact: true }).tap();
  await expect(page.getByText("This encounter was deleted on another device")).toBeVisible();
  await page.getByRole("button", { name: "Save as a new encounter" }).tap();
  await expect.poll(async () => (await send<{ items: Encounter[] }>(path)).items.map(row => [row.name, row.combatants[0]?.hp]))
    .toEqual([["Toll bridge", 8]]);
  await expect(page.getByText("This encounter was deleted on another device")).toHaveCount(0);
  await expect(page.locator(".combat-setup option", { hasText: "Toll bridge" })).toHaveCount(1);
});
