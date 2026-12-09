import { randomUUID } from "node:crypto";
import type { Encounter } from "../apps/web/src/features/combat/model.js";
import { type Campaign, type Entity } from "@dmsp/shared";
import { api, expect, test } from "./harness.js";

test("Table sends a generated encounter to combat and persists damage and turn", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Combat test campaign" }, 201);
  await page.goto(`/table/generators/encounters?campaign=${campaign.id}`);
  await page.getByLabel("Number of enemies").fill("2");
  await page.getByText("Advanced", { exact: true }).tap();
  await page.getByRole("checkbox", { name: "Allow creatures from any biome" }).check();
  await page.getByRole("button", { name: "Generate encounter" }).tap();
  const creature = page.getByRole("link", { name: /^(Goblin|Hobgoblin)$/ });
  await expect(creature).toBeVisible();
  const name = await creature.innerText();
  await page.getByLabel("Starting HP per enemy").fill("11");
  await page.getByRole("button", { name: "Send to combat tracker" }).tap();
  await page.getByRole("link", { name: "Open combat tracker" }).tap();
  await expect(page).toHaveURL(/\/table\/combat\?/);

  const first = page.getByRole("listitem").filter({ hasText: name + " 1" });
  const second = page.getByRole("listitem").filter({ hasText: name + " 2" });
  await expect(first.getByText("HP 11 / 11")).toBeVisible();
  await expect(second.getByText("HP 11 / 11")).toBeVisible();
  await page.getByRole("button", { name: "Start combat" }).tap();
  const turn = page.getByRole("status").filter({ hasText: /Round\s*1/ });
  await expect(turn).toBeVisible();
  const inspector = page.getByRole("region", { name: name + " 1", exact: true });
  await inspector.getByText("View stat block", { exact: true }).tap();
  await expect(inspector.getByRole("link", { name: "Open in Table reference" })).toBeVisible();
  await expect(page).toHaveURL(/\/table\/combat\?/);
  const actions = page.getByRole("region", { name: "Damage, healing and conditions" });
  await actions.getByRole("button", { name: "3", exact: true }).tap();
  await expect(actions.getByRole("spinbutton", { name: "HP adjustment" })).toHaveValue("3");
  const saved = page.waitForResponse(response => response.request().method() === "PUT" &&
    response.url().includes(`/campaigns/${campaign.id}/combats/`) && response.ok());
  await actions.getByRole("button", { name: "Damage", exact: true }).tap();
  await saved;
  await expect(first.getByText("HP 8 / 11")).toBeVisible();
  await page.reload();
  await expect(first.getByText("HP 8 / 11")).toBeVisible();
  await expect(second.getByText("HP 11 / 11")).toBeVisible();
  await expect(turn).toBeVisible();
});

test("prepared session opens in Table and survives reload with the device offline", async ({ page, request, context }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Session test campaign" }, 201);
  await page.goto(`/manage/sessions?campaign=${campaign.id}`);
  await page.getByLabel("Session title").fill("The synthetic bridge");
  await page.getByRole("button", { name: "Create draft" }).click();
  await page.getByRole("navigation", { name: "Preparation step" }).getByRole("button", { name: "Opening beat" }).click();
  await page.getByPlaceholder("Write Markdown. Type @ to link a campaign entity.").fill("Cross the **silver bridge**.");
  await page.getByLabel("Preparation status").selectOption("ready");
  await page.getByRole("button", { name: "Save session" }).click();
  await expect(page.getByText("Session saved.").first()).toBeVisible();
  await page.getByRole("link", { name: "Open at the table" }).click();
  await expect(page.getByRole("heading", { name: "The synthetic bridge" })).toBeVisible();
  await expect(page.getByText("silver bridge", { exact: true })).toBeVisible();

  await page.getByLabel("Offline preparation · Server connected").tap();
  await page.getByRole("button", { name: "Prepare Table app" }).tap();
  await expect(page.getByText("App files verified. Table routes can open offline.")).toBeVisible();
  await page.getByRole("button", { name: "Prepare selected campaign and session" }).tap();
  await expect(page.getByText("Notes are saved on this device.", { exact: false })).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Device offline", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "The synthetic bridge" })).toBeVisible();
  await expect(page.getByText("silver bridge", { exact: true })).toBeVisible();
});

for (const viewport of [{ width: 1200, height: 750 }, { width: 750, height: 1200 }]) {
  test(`combat turn bar and versioned undo at ${viewport.width}×${viewport.height}`, async ({ page, request }) => {
    await page.setViewportSize(viewport);
    const send = api(request);
    const campaign = await send<Campaign>("/campaigns", "POST", { name: "Tablet combat" }, 201);
    const path = `/campaigns/${campaign.id}/combats`;
    const scout = {
      id: randomUUID(), name: "Scout", initiative: 20, hp: 11, maxHp: 11,
      conditions: [{ id: randomUUID(), name: "Marked", turns: 1 }],
    };
    const combatants = [scout, ...Array.from({ length: 18 }, (_, index) => ({
      id: randomUUID(), name: `Guard ${index + 1}`, initiative: 18 - index, hp: 5, maxHp: 5,
    }))];
    const encounter = await send<Encounter>(path, "POST", { id: randomUUID(), name: "Stone bridge", combatants }, 201);
    const detailPath = path + "/" + encounter.id;
    await page.goto(`/table/combat?campaign=${campaign.id}&encounter=${encounter.id}`);
    await expect(page.getByRole("heading", { name: "Roster" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Scout · Initiative 20" })).toBeVisible();
    await page.getByRole("button", { name: "Start combat" }).tap();
    const next = page.getByRole("button", { name: "Next turn" });
    await expect(next).toBeInViewport();
    await page.locator("main").evaluate(main => { main.scrollTop = main.scrollHeight; });
    await expect(next).toBeInViewport();
    expect(await page.locator("main").evaluate(main => main.scrollWidth)).toBeLessThanOrEqual(viewport.width);

    // Legacy turn-count conditions still expire when their owner's turn passes.
    await next.tap();
    await expect(page.locator(".ui-toast").filter({ hasText: "Conditions expired for Scout" })).toBeVisible();
    const undo = page.getByRole("button", { name: "Undo last change" }).first();
    await undo.tap();
    await expect(page.locator(".ui-toast").filter({ hasText: "Last change undone." })).toBeVisible();
    await expect.poll(async () => {
      const restored = await send<Encounter>(detailPath);
      return { round: restored.round, activeId: restored.activeId, scout: restored.combatants[0] };
    }).toMatchObject({ round: 1, activeId: scout.id, scout });

    // Damage uses the remembered amount (1) and can be undone; changes are local-first and sync in order.
    await page.getByRole("button", { name: "Damage", exact: true }).tap();
    await expect(page.getByRole("button", { name: /^Scout .*HP 10 \/ 11/ })).toBeVisible();
    await expect.poll(async () => (await send<Encounter>(detailPath)).combatants[0]?.hp).toBe(10);
    await undo.tap();
    await expect(page.getByRole("button", { name: /^Scout .*HP 11 \/ 11/ })).toBeVisible();
    await expect.poll(async () => (await send<Encounter>(detailPath)).combatants[0]?.hp).toBe(11);
  });
}
test("Table reference opens prepared creatures and searches recent records and Spanish aliases offline", async ({ page, request, context }, info) => {
  const throttle = await context.newCDPSession(page);
  await throttle.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Offline reference test" }, 201);
  await send<Encounter>(`/campaigns/${campaign.id}/combats`, "POST", {
    id: randomUUID(), name: "Demo encounter", combatants: [{
      id: randomUUID(), name: "Hobgoblin", initiative: 9, hp: 11, maxHp: 11, ref: "creature/hobgoblin|mm",
    }],
  }, 201);
  await send(`/campaigns/${campaign.id}/sessions`, "POST", {
    id: randomUUID(), name: "Demo session", prep: {
      characters: "", opening: "", scenes: "", discoveries: "", locations: "",
      npcs: "", opposition: "@[Goblin](5e:creature/goblin|mm)", rewards: "",
    },
  }, 201);
  const reference = "/table/reference?";
  await page.goto(reference + new URLSearchParams({ ref: "spell/fire-bolt|phb", campaign: campaign.id }));
  await expect(page.getByRole("heading", { name: "Fire Bolt" })).toBeVisible();

  await page.getByLabel("Offline preparation · Server connected").tap();
  await page.getByRole("button", { name: "Prepare Table app" }).tap();
  await expect(page.getByText("App files verified. Table routes can open offline.")).toBeVisible();
  await page.getByRole("button", { name: "Prepare selected campaign", exact: true }).tap();
  await expect(page.getByText(/Notes are saved on this device/)).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await page.getByRole("combobox", { name: "Language" }).selectOption("es");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await page.goto(reference + new URLSearchParams({ campaign: campaign.id }));
  await expect(page.getByText(/Fichas \(4\).*Criaturas \(2\).*Estados \(1\)/)).toBeVisible();
  const bytes = await page.evaluate(async () => {
    const cache = await caches.open("dmsp-book-v1");
    return (await Promise.all((await cache.keys()).map(async key =>
      (await (await cache.match(key))!.arrayBuffer()).byteLength))).reduce((sum, size) => sum + size, 0);
  });
  info.annotations.push({ type: "book-cache-size", description: `${bytes} bytes` });
  expect(bytes).toBeLessThan(16 * 1024 * 1024);

  await context.setOffline(true);
  await page.goto(reference + new URLSearchParams({ ref: "creature/hobgoblin|mm", campaign: campaign.id }));
  await expect(page.getByRole("heading", { name: "Hobgoblin" })).toBeVisible();
  await expect(page.getByText("Disponible sin conexión", { exact: true }).last()).toBeVisible();
  await expect(page.getByText("Longsword", { exact: false }).first()).toBeVisible();
  await page.getByRole("button", { name: /Volver/ }).tap();

  const search = page.getByRole("searchbox", { name: "Buscar en los libros" });
  await search.fill("derribado");
  await expect(page.getByRole("button", { name: /Prone.*Derribado/ })).toBeVisible();
  await search.fill("trasgo");
  await page.getByRole("button", { name: /Goblin.*Trasgo/ }).tap();
  await expect(page.getByRole("heading", { name: "Goblin" })).toBeVisible();
  await page.getByRole("button", { name: /Volver/ }).tap();
  await search.fill("fire bolt");
  await page.getByRole("button", { name: /Fire Bolt/ }).tap();
  await expect(page.getByRole("heading", { name: "Fire Bolt" })).toBeVisible();
});


test("Table awards XP using active campaign PCs and accepts a PC with no HP", async ({ page, request, context }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "XP test" }, 201);
  const path = `/campaigns/${campaign.id}`;
  async function pc(name: string, active: boolean) {
    return send<Entity>(path + "/entities", "POST", { type: "pc", name, data: { ac: 14, active } }, 201);
  }
  const guest = await pc("Mara", true);
  await pc("Lea", true);
  await pc("Ivo", true);
  await pc("Sera", false);
  const session = await send<{ id: string }>(path + "/sessions", "POST", { id: randomUUID(), name: "XP session" }, 201);
  const encounter = await send<Encounter>(path + "/combats", "POST", {
    id: randomUUID(), name: "Broken gate", combatants: [{
      id: randomUUID(), name: "Practice foe", kind: "monster", initiative: 1, hp: 0, maxHp: 7, xp: 90, conditions: [],
    }],
  }, 201);

  const throttle = await context.newCDPSession(page);
  await throttle.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.goto(`/table/combat?campaign=${campaign.id}&encounter=${encounter.id}&session=${session.id}`);
  await page.getByRole("combobox", { name: "Language" }).selectOption("es");
  const isPc = page.getByRole("checkbox", { name: "Es un PJ" });
  await isPc.check();
  await page.getByRole("textbox", { name: "Nombre del combatiente" }).fill("Nara");
  await page.getByRole("spinbutton", { name: "Iniciativa", exact: true }).fill("18");
  await page.getByRole("spinbutton", { name: "CA", exact: true }).fill("15");
  const add = page.getByRole("button", { name: "A\u00f1adir combatiente", exact: true });
  await add.tap();
  await expect(page.getByRole("button", { name: /^Nara.*PG \u2014.*CA 15/ })).toBeVisible();

  await isPc.check();
  await page.getByRole("combobox", { name: "PJ de la campa\u00f1a" }).selectOption(guest.id);
  await page.getByRole("spinbutton", { name: "Iniciativa", exact: true }).fill("12");
  await add.tap();
  await expect(page.getByRole("button", { name: /^Mara.*PG \u2014.*CA 14/ })).toBeVisible();

  await page.getByRole("button", { name: "Iniciar combate" }).tap();
  await page.getByRole("button", { name: "Acciones del encuentro" }).tap();
  await page.getByRole("button", { name: "Terminar encuentro" }).tap();
  const totals = "1 asalto \u00b7 90 PX en total \u00b7 30 PX por PJ";
  await expect(page.getByText(totals, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Anotar en la sesi\u00f3n" }).tap();
  await expect.poll(async () => (await send<{ log?: Array<{ text: string }> }>(path + "/sessions/" + session.id)).log)
    .toMatchObject([{ text: encounter.name + " \u00b7 " + totals }]);
  expect(await send(path + "/entities/" + guest.id)).toEqual(guest);
});
