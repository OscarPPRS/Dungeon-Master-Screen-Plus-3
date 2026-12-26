import { randomUUID } from "node:crypto";
import type { Campaign, Entity } from "@dmsp/shared";
import { api, expect, test } from "./harness.js";

const months = ["Frostmoot", "Thawtide", "Bloomrise", "Highsun"].map(name => ({ name, days: 30 }));
const emptyPrep = { characters: "", opening: "", scenes: "", discoveries: "", locations: "", npcs: "", opposition: "", rewards: "" };

test("Table travel rolls weather and watch checks, announces dated events and rolls tables from notes", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Road campaign" }, 201);
  const base = `/campaigns/${campaign.id}`;
  await send(base + "/world/calendar", "POST", { action: "configure", months, date: { year: 1490, month: 1, day: 1 }, version: 0 });
  const place = (name: string) => send<Entity>(base + "/entities", "POST",
    { type: "location", name, data: { kind: "landmark", zone: { biome: "forest" } } }, 201);
  await place("Dune Gate");
  await place("Salt Well");
  const npc = await send<Entity>(base + "/entities", "POST", { type: "npc", name: "Quillwen", data: {
    dates: [{ id: randomUUID(), kind: "birth", label: "", date: { year: 1460, month: 1, day: 2 } }],
  } }, 201);
  await send(base + "/entities", "POST", { type: "threat", name: "Ash Cult", data: {
    dates: [{ id: randomUUID(), kind: "deadline", label: "Ritual", date: { year: 1490, month: 1, day: 2 } }],
  } }, 201);
  const table = await send<{ id: string }>(base + "/tables", "POST",
    { name: "Road omens", entries: [{ text: "A crow circles", weight: 1 }] }, 201);
  const sessionId = randomUUID();
  await send(base + "/sessions", "POST", {
    id: sessionId, name: "The forest road", status: "ready",
    prep: { ...emptyPrep, opening: `Omen: @[Road omens](table:${table.id})` },
  }, 201);

  await page.goto(`/table/notes?campaign=${campaign.id}&session=${sessionId}`);
  await expect(page.getByRole("heading", { name: "The forest road" })).toBeVisible();
  await page.getByRole("button", { name: "Roll Road omens" }).tap();
  await expect(page.getByText("A crow circles")).toBeVisible();
  await page.getByRole("button", { name: "Add the result to the session journal" }).tap();
  await expect(page.getByText("Road omens: A crow circles")).toBeVisible();

  await page.getByRole("button", { name: "Travel", exact: true }).tap();
  for (const [label, name] of [["Origin", "Dune Gate"], ["Destination", "Salt Well"]] as const) {
    await page.getByRole("combobox", { name: label, exact: true }).fill(name);
    await page.getByRole("option", { name: new RegExp(name) }).tap();
  }
  await page.getByLabel("Duration", { exact: true }).fill("24");
  await page.getByRole("checkbox", { name: "Roll encounter checks per watch" }).check();
  await page.getByLabel("Encounter on").fill("6");
  await page.getByRole("button", { name: "Travel", exact: true }).last().tap();
  await page.getByRole("button", { name: "Confirm" }).tap();

  const results = page.getByRole("region", { name: "Travel results" });
  await expect(results.getByText("6 on d6: 4 rolls, 4 encounters.")).toBeVisible();
  await expect(results.getByText(/^1 Frostmoot 1490$/)).toBeVisible();
  await expect(page.locator(".ui-toast").filter({ hasText: "Dates reached: Deadline Ritual, Ash Cult (2 Frostmoot 1490)" })).toBeVisible();
  // Suggestions load one by one; wait for all of them so rows stop reflowing under the finger.
  await expect(results.getByRole("button", { name: "Prepare combat" })).toHaveCount(4);
  const first = results.getByRole("listitem").filter({ hasText: "morning" });
  await expect(first).toContainText(/goblin \(CR/i);
  // Ignore first: the "Sent to combat" toast slides in over the lower rows afterwards.
  const second = results.getByRole("listitem").filter({ hasText: "afternoon" });
  await second.getByRole("button", { name: "Ignore" }).tap();
  await expect(second.getByText("Ignored")).toBeVisible();
  await first.getByRole("button", { name: "Prepare combat" }).tap();
  await expect(first.getByRole("button", { name: "Open combat tracker" })).toBeVisible();
  const combats = await send<{ items: { name: string }[] }>(base + "/combats");
  expect(combats.items.map(item => item.name)).toEqual([expect.stringMatching(/^(Hob)?goblin, 1 Frostmoot 1490, morning$/i)]);
  await results.getByRole("button", { name: "Done" }).tap();

  await expect(page.getByText(/Weather: 1 Frostmoot 1490: /)).toBeVisible();
  await expect(page.getByText("Dates reached: Deadline Ritual, Ash Cult (2 Frostmoot 1490)", { exact: true }).first()).toBeVisible();
  const { log } = await send<{ log: { text: string }[] }>(base + "/sessions/" + sessionId);
  expect(log.map(entry => entry.text)).toEqual([
    expect.stringMatching(/^Road omens: A crow circles/), expect.stringMatching(/^Travel from Dune Gate to Salt Well/),
    expect.stringMatching(/^Dates reached: Deadline Ritual/),
  ]);

  await page.goto(`/manage/world/${npc.id}?campaign=${campaign.id}`);
  const dates = page.getByRole("heading", { name: "Dates", exact: true }).locator("..");
  await expect(dates.getByText("Age")).toBeVisible();
  await expect(dates).toContainText("30");
  await expect(dates).toContainText("2 Frostmoot 1460");
});
