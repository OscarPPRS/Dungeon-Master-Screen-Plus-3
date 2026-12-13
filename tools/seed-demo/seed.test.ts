import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { API_BASE, ENTITY_TYPES, Entity, extractMentions } from "@dmsp/shared";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../../apps/server/src/core/app.js";
import { openDb } from "../../apps/server/src/db/db.js";
import { DEMO_CAMPAIGN_NAME, demoContent, keyring } from "./content.js";
import { SeedError, findDemoCampaigns, seedDemo } from "./seed.js";

let appDataDir: string;
let db: ReturnType<typeof openDb>;
let app: ReturnType<typeof buildApp>;
let url: string;

beforeAll(async () => {
  appDataDir = await mkdtemp(join(tmpdir(), "dmsp-seed-demo-"));
  db = openDb(":memory:");
  app = buildApp({ db, config: { host: "127.0.0.1", port: 0, fivetoolsDataDir: null, appDataDir } });
  url = await app.listen({ host: "127.0.0.1", port: 0 });
});

afterAll(async () => {
  await app.close();
  db.close();
  await rm(appDataDir, { recursive: true, force: true });
});

const get = async <T>(path: string): Promise<T> => (await fetch(url + API_BASE + path)).json() as Promise<T>;

it("builds valid entries whose mentions all point at demo entries", () => {
  const id = keyring();
  const content = demoContent(id);
  const ids = new Set(content.entities.map(entity => id(entity.key)));
  for (const { key, ...spec } of content.entities) {
    const now = new Date().toISOString();
    Entity.parse({ ...spec, id: id(key), campaignId: content.campaign.id, imageAssetId: null,
      createdAt: now, updatedAt: now, version: 0, deletedAt: null });
    for (const { target } of extractMentions(spec.body)) {
      if (target.kind === "entity") expect(ids, `${key} mentions an unknown entry`).toContain(target.id);
    }
  }
  expect(new Set(content.entities.map(entity => entity.type))).toEqual(new Set(ENTITY_TYPES));
});

it("seeds the demo campaign through the API and refuses or replaces on a second run", async () => {
  const result = await seedDemo({ url });
  const { campaignId } = result;
  const scope = `/campaigns/${campaignId}`;

  const entities = (await get<{ items: Entity[] }>(scope + "/entities?limit=200")).items;
  expect(new Set(entities.map(entity => entity.type))).toEqual(new Set(ENTITY_TYPES));
  const byName = (name: string) => entities.find(entity => entity.name === name)!;
  expect(byName("PNJ Pastor").type).toBe("npc"); // improvised at the table
  const villain = byName("PNJ Villano");
  expect(villain.imageAssetId).toBeTruthy();
  expect((await get<unknown[]>(`${scope}/entities/${villain.id}/backlinks`)).length).toBeGreaterThan(3);
  expect((await get<{ members: unknown[] }>(`${scope}/entities/${byName("Facción 3").id}/relations`)).members).toHaveLength(1);

  const maps = (await get<{ items: { id: string }[] }>(scope + "/maps")).items;
  expect(maps).toHaveLength(3);
  const markers = await Promise.all(maps.map(map => get<{ items: { childMapId: string | null }[] }>(`${scope}/maps/${map.id}/markers`)));
  expect(markers.flatMap(page => page.items).filter(marker => marker.childMapId)).toHaveLength(2);

  const sessions = await get<{ name: string; status: string; cast?: string[]; combats?: string[]; log?: unknown[]; loot?: unknown[] }[]>(
    scope + "/sessions/journal");
  expect(sessions.map(session => session.status)).toEqual(["played", "ready", "draft"]);
  expect(sessions[1]!.cast?.length).toBeGreaterThan(3);
  expect(sessions[1]!.combats).toHaveLength(2);
  expect(sessions[0]!.loot).toHaveLength(3); // two finds and the tavern sale
  expect(sessions[0]!.log!.length).toBeGreaterThan(6); // notes, sale, travel, dates reached, long rest

  const combats = (await get<{ items: { finished: boolean }[] }>(scope + "/combats")).items;
  expect(combats.map(combat => combat.finished).sort()).toEqual([false, false, true]);
  const calendar = await get<{ label: string }>(scope + "/world/calendar");
  expect(JSON.stringify(calendar)).toContain("Marzo");
  const tables = (await get<{ items: unknown[] }>(scope + "/tables")).items;
  expect(tables).toHaveLength(3);

  expect(existsSync(join(appDataDir, "assets", campaignId))).toBe(true);
  await expect(seedDemo({ url })).rejects.toThrow(SeedError);
  const replaced = await seedDemo({ url, replace: true });
  const remaining = await findDemoCampaigns(url);
  expect(remaining.map(campaign => campaign.id)).toEqual([replaced.campaignId]);
  expect(remaining[0]!.name).toBe(DEMO_CAMPAIGN_NAME);
  expect(existsSync(join(appDataDir, "assets", campaignId))).toBe(false);
  expect(existsSync(join(appDataDir, "assets", replaced.campaignId))).toBe(true);
}, 60_000);
