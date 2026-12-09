import { randomUUID } from "node:crypto";
import type { Encounter } from "../apps/web/src/features/combat/model.js";
import { newSyncFields, type Campaign, type Entity, type MapMarker } from "@dmsp/shared";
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
  await expect(page.getByText("Notes for this selection are saved on this device.", { exact: false })).toBeVisible();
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
test("Manage closes a played session with its Table journal and carries an unrevealed clue", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Campaign for session closure" }, 201);
  const id = randomUUID();
  const sessions = `/campaigns/${campaign.id}/sessions`;
  const draft = await send<{ prep: Record<string, string>; version: number }>(sessions, "POST", { id, name: "Old watchtower" }, 201);
  await send(sessions + "/" + id, "PUT", { ...draft, name: "Old watchtower", status: "ready",
    prep: { ...draft.prep, discoveries: "- The door is barred\n- A second entrance" } });
  await page.addInitScript(() => localStorage.setItem("dmsp.language", "es"));
  const query = `?campaign=${campaign.id}&session=${id}`;
  await page.goto("/table/notes" + query);
  const reveal = page.getByRole("button", { name: "Revelar", exact: true }).first();
  const wrote = () => page.waitForResponse(response => response.request().method() === "PUT" &&
    response.url().endsWith(sessions + "/" + id) && response.ok());
  await Promise.all([wrote(), reveal.click()]);
  await page.locator(".session-live textarea").fill("Dos guardias huyeron.");
  await Promise.all([wrote(), page.locator(".session-live form").getByRole("button", { name: "Añadir nota" }).click()]);
  await page.goto("/manage/sessions" + query);
  await expect(page.getByText("Dos guardias huyeron.")).toBeVisible();
  await expect(page.locator(".session-discoveries li").first().locator("time")).toBeVisible();
  await page.getByRole("button", { name: "Cerrar sesión", exact: true }).click();
  await page.getByLabel("Resumen del resultado").fill("La torre es **segura**.");
  await page.getByLabel("PX del grupo").fill("200");
  await page.getByLabel("Botín encontrado").fill("- Una llave (10 po)");
  await page.getByRole("button", { name: "Cerrar sesión", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Jugada" })).toBeVisible();
  await expect(page.getByText("Una llave (10 po)")).toBeVisible();
  await expect(page.getByText("PX del grupo · 200")).toBeVisible();
  await expect(page.getByLabel("Título de la sesión")).toHaveCount(0);
  const next = await send<{ items: { id: string; status: string }[] }>(sessions);
  const nextId = next.items.find(session => session.status === "draft")?.id;
  expect(nextId).toBeTruthy();
  const nextDraft = await send<{ prep: { discoveries: string } }>(sessions + "/" + nextId);
  expect(nextDraft.prep.discoveries).toBe("- A second entrance");
  await page.getByRole("button", { name: "Reabrir", exact: true }).click();
  await expect(page.getByRole("button", { name: "Cerrar sesión", exact: true })).toBeVisible();
});

test("Spanish party actions advance the world and a Table shop sale can be undone in Manage", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Campaign for party activities" }, 201);
  const base = `/campaigns/${campaign.id}`;
  const id = randomUUID();
  await send(base + "/sessions", "POST", { id, name: "Market road", status: "ready" }, 201);
  const calendar = base + "/world/calendar";
  await send(calendar, "POST", { action: "configure", months: [{ name: "Bruma", days: 30 }],
    date: { year: 1, month: 1, day: 1 }, version: 0 });
  const locate = (name: string) => send<Entity>(base + "/entities", "POST", { type: "location", name, data: { kind: "settlement" } }, 201);
  const origin = await locate("Mirador");
  const destination = await locate("Pinar");
  const map = await send<{ id: string }>(base + "/maps", "POST", { ...newSyncFields(), campaignId: campaign.id, name: "Ruta" }, 201);
  const markerPath = base + "/maps/" + map.id + "/markers";
  const marker = (kind: "entity" | "party", x: number, entityId: string | null) =>
    send<MapMarker>(markerPath, "POST", { ...newSyncFields(), campaignId: campaign.id, mapId: map.id, kind, x, y: 0.4, entityId }, 201);
  const party = await marker("party", 0.1, null);
  await marker("entity", 0.2, origin.id);
  await marker("entity", 0.8, destination.id);
  const shop = await send<Entity>(base + "/entities", "POST", { name: "Tienda del Pinar", type: "shop", data: {
    businessType: "Almacén", inventory: [{ name: "Cuerda", quantity: 3, priceCp: 100, ref: null }],
  } }, 201);
  await page.addInitScript(() => localStorage.setItem("dmsp.language", "es"));
  const query = `?campaign=${campaign.id}&session=${id}`;
  const confirm = () => page.getByRole("dialog").getByRole("button", { name: "Confirmar", exact: true }).click();

  await page.goto("/manage/sessions" + query);
  await page.getByRole("button", { name: "Viajar", exact: true }).click();
  await page.getByRole("combobox", { name: "Origen", exact: true }).fill("Mirador");
  await page.getByRole("option", { name: /Mirador/ }).click();
  await page.getByRole("combobox", { name: "Destino", exact: true }).fill("Pinar");
  await page.getByRole("option", { name: /Pinar/ }).click();
  await page.getByRole("spinbutton", { name: "Duración", exact: true }).fill("2");
  await page.locator("form").getByRole("button", { name: "Viajar", exact: true }).click();
  await confirm();
  await expect(page.getByText("Viaje de Mirador a Pinar · 2 horas")).toBeVisible();
  expect(await send<MapMarker>(markerPath + "/" + party.id)).toMatchObject({ x: 0.8, version: 1 });

  await page.goto(`/manage/world?campaign=${campaign.id}`);
  await page.locator("summary").filter({ hasText: "1 Bruma 1 · 02:00" }).click();
  await page.getByText("Historial", { exact: true }).click();
  await page.getByRole("button", { name: "Deshacer acción del grupo", exact: true }).click();
  await confirm();
  await expect(page.getByText("Acción del grupo deshecha", { exact: false })).toBeVisible();
  expect(await send<MapMarker>(markerPath + "/" + party.id)).toMatchObject({ x: 0.1, version: 2 });
  expect(await send(base + "/sessions/" + id)).toMatchObject({ log: [] });

  await page.goto("/table/notes" + query);
  await page.getByRole("button", { name: "Descanso largo", exact: true }).click();
  await page.locator(".session-live form").getByRole("button", { name: "Descanso largo", exact: true }).click();
  await confirm();
  await expect(page.getByText("Descanso largo · 8 horas")).toBeVisible();
  expect(await send(calendar)).toMatchObject({ currentDate: "1 Bruma 1 · 08:00" });

  const destinationUrl = `/world/${shop.id}?campaign=${campaign.id}`;
  await page.goto("/table" + destinationUrl);
  await page.getByRole("button", { name: "Vender Cuerda", exact: true }).click();
  await expect(page.getByLabel("Comprador (opcional)")).toBeVisible();
  await page.getByLabel("Comprador (opcional)").fill("Lina");
  await page.getByLabel("Cantidad vendida").fill("2");
  await page.getByLabel("Precio pactado por unidad").fill("1.5");
  await page.getByRole("button", { name: "Vender", exact: true }).click();
  await expect(page.getByText("Venta registrada.")).toBeVisible();
  expect(await send(base + "/sessions/" + id)).toMatchObject({ log: expect.arrayContaining([
    expect.objectContaining({ text: "Lina compra 2 × Cuerda a 1 po 5 pp" }),
  ]) });
  await page.goto("/manage" + destinationUrl);
  await page.getByRole("button", { name: "Deshacer última venta" }).click();
  await expect(page.getByText("Venta deshecha.")).toBeVisible();
  expect(await send(base + "/entities/" + shop.id)).toMatchObject({ data: { inventory: [{ quantity: 3, priceCp: 100 }] } });
});
