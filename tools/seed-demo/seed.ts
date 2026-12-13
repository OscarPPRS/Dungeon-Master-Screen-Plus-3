/**
 * Creates the demo campaign through the app's HTTP API (see README.md). Every write goes through the same routes the
 * web app uses, so the result is exactly what the app would store.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { API_BASE, newSyncFields, type Campaign, type Entity } from "@dmsp/shared";
import { discoveries } from "../../apps/server/src/features/sessions/discoveries.js";
import { BOOK_REFS, CREATURES, DEMO_CAMPAIGN_NAME, MONTHS, START_DATE, demoContent, keyring, type Id } from "./content.js";

export const ASSETS_DIR = fileURLToPath(new URL("./assets/", import.meta.url));

export interface SeedOptions {
  /** Server origin, e.g. http://localhost:4317. */
  url: string;
  /** Soft-delete an existing "Campaña de ejemplo" first (otherwise the seed refuses to run). */
  replace?: boolean;
  log?: (message: string) => void;
}

export class SeedError extends Error {}

type Json = Record<string, unknown>;
interface Versioned { id: string; version: number }

function client(origin: string) {
  const base = origin.replace(/\/$/, "") + API_BASE;
  return async function api<T = Json>(method: string, path: string, body?: unknown): Promise<T> {
    const init: RequestInit = { method };
    if (body instanceof FormData) init.body = body;
    else if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers = { "content-type": "application/json" };
    }
    const response = await fetch(base + path, init);
    const text = await response.text();
    if (!response.ok) throw new SeedError(`${method} ${path} → ${response.status}: ${text.slice(0, 500)}`);
    return (text ? JSON.parse(text) : undefined) as T;
  };
}
type Api = ReturnType<typeof client>;

async function listAll<T>(api: Api, path: string): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  do {
    const page: { items: T[]; nextCursor: string | null } =
      await api("GET", path + (path.includes("?") ? "&" : "?") + "limit=200" + (cursor ? "&cursor=" + cursor : ""));
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

/** Demo campaigns that exist (not deleted) on the server. */
export async function findDemoCampaigns(url: string) {
  return (await listAll<Campaign>(client(url), "/campaigns")).filter(campaign => campaign.name === DEMO_CAMPAIGN_NAME);
}

async function bookRecord(api: Api, ref: string): Promise<Json | null> {
  try {
    return await api<Json>("GET", "/book/record?ref=" + encodeURIComponent(ref));
  } catch {
    return null;
  }
}

/** The monster entity: the book wolf copied and modified when book data exists, a minimal stat block otherwise. */
async function mistWolfStatblock(api: Api) {
  const record = await bookRecord(api, CREATURES.wolf.ref);
  const raw: Json = record?.raw && typeof record.raw === "object" ? { ...record.raw as Json } : {
    size: ["M"], type: "beast", alignment: ["U"], ac: [13], speed: { walk: 40 },
    str: 12, dex: 15, con: 12, int: 3, wis: 12, cha: 6, passive: 13,
  };
  for (const key of ["soundClip", "referenceSources", "reprintedAs", "hasToken", "hasFluffImages", "srd", "basicRules"]) {
    delete raw[key];
  }
  const traits = Array.isArray(raw.trait) ? raw.trait : [];
  return {
    ...raw, name: "Lobo de la niebla", hp: { average: 22, formula: "4d8 + 4" }, cr: "1/2",
    trait: [...traits, { name: "Niebla", entries: ["El lobo tiene ventaja en las pruebas de Sigilo mientras haya niebla."] }],
  };
}

export async function seedDemo({ url, replace = false, log = () => {} }: SeedOptions) {
  const api = client(url);
  await api("GET", "/health");

  const existing = await findDemoCampaigns(url);
  if (existing.length && !replace) {
    throw new SeedError(`"${DEMO_CAMPAIGN_NAME}" already exists (${existing.map(c => c.id).join(", ")}). ` +
      "Run with --replace to delete it and create it again.");
  }
  for (const campaign of existing) {
    await api("DELETE", `/campaigns/${campaign.id}?version=${campaign.version}`);
    log(`Deleted the previous demo campaign ${campaign.id}`);
  }

  const missing: string[] = [];
  const bookAvailable = Boolean(await bookRecord(api, CREATURES.wolf.ref));
  if (bookAvailable) {
    for (const ref of BOOK_REFS) if (!await bookRecord(api, ref)) missing.push(ref);
    if (missing.length) log("Book references not found (links will show as missing): " + missing.join(", "));
  } else {
    log("Book data is not available: book links are kept, the monster gets a minimal stat block.");
  }

  const id = keyring();
  const content = demoContent(id);
  const campaignId = content.campaign.id;
  const scope = `/campaigns/${campaignId}`;
  const sync = () => {
    const { createdAt, updatedAt } = newSyncFields();
    return { campaignId, createdAt, updatedAt, version: 0, deletedAt: null };
  };

  await api("POST", "/campaigns", content.campaign);
  log(`Created campaign ${campaignId}`);
  await api("POST", scope + "/name-cultures", content.nameCulture);
  for (const table of content.tables) await api("POST", scope + "/tables", table);

  // Assets: the three maps and a portrait, uploaded like the map page does.
  const assets = new Map<string, { id: string; width: number; height: number }>();
  for (const file of ["mapa-region.png", "mapa-ciudad.png", "mapa-mazmorra.png", "retrato-villano.png"]) {
    const form = new FormData();
    form.append("file", new Blob([await readFile(join(ASSETS_DIR, file))], { type: "image/png" }), file);
    assets.set(file, await api("POST", scope + "/assets", form));
  }

  const entities = new Map<string, Entity>();
  const statblock = await mistWolfStatblock(api);
  // Create shops after NPCs so shop.data.ownerId always points at an existing NPC.
  const orderedEntities = [
    ...content.entities.filter(spec => spec.type !== "shop"),
    ...content.entities.filter(spec => spec.type === "shop"),
  ];
  for (const { key, ...spec } of orderedEntities) {
    const body: Json = { ...spec, id: id(key), imageAssetId: null };
    if (key === "npc.villano") body.imageAssetId = assets.get("retrato-villano.png")!.id;
    if (key === "mon.lobo") body.data = { ...spec.data, statblock };
    entities.set(key, await api<Entity>("POST", scope + "/entities", body));
  }
  log(`Created ${entities.size} entries`);

  // Calendar first, then clocks (their history captures the world date).
  await api("POST", scope + "/world/calendar", { action: "configure", months: MONTHS, date: START_DATE, version: 0, language: "es" });
  const clocks = new Map<string, Versioned>();
  for (const clock of content.clocks) {
    const created = await api<Versioned>("POST", `${scope}/world/entities/${id(clock.entityKey)}/clocks`,
      { id: id(clock.key), name: clock.name, segments: clock.segments });
    clocks.set(clock.key, await api<Versioned>("POST", `${scope}/world/entities/${id(clock.entityKey)}/clocks/${created.id}/actions`,
      { action: "set", filled: clock.filled, version: created.version }));
  }

  // Maps: create every map first so markers can open child maps.
  for (const [index, map] of content.maps.entries()) {
    await api("POST", scope + "/maps", { ...sync(), id: id(map.key), name: map.name,
      locationEntityId: map.locationKey && id(map.locationKey), sort: index });
  }
  for (const map of content.maps) {
    const asset = assets.get(map.file)!;
    await api("POST", `${scope}/maps/${id(map.key)}/versions`, { ...sync(), id: id(map.key + ".v1"), mapId: id(map.key),
      name: "Versión 1", assetId: asset.id, width: asset.width, height: asset.height, sort: 0 });
    for (const marker of map.markers) {
      await api("POST", `${scope}/maps/${id(map.key)}/markers`, { ...sync(), id: id(marker.key), mapId: id(map.key),
        mapVersionId: null, kind: marker.kind, entityId: marker.entityKey ? id(marker.entityKey) : null,
        label: marker.label ?? "", icon: "", x: marker.x, y: marker.y,
        childMapId: marker.childMapKey ? id(marker.childMapKey) : null, hidden: marker.hidden ?? false });
    }
  }
  log(`Created ${content.maps.length} maps`);

  await createCombats(api, scope, id, entities);
  await playSessions(api, scope, campaignId, id, content.sessions, clocks);
  log("Created 3 sessions (played, prepared, draft) and 3 combats");
  return { campaignId, entries: entities.size, bookAvailable, missingBookRefs: missing };
}

function pcCombatant(pc: Entity, initiative = 0) {
  if (pc.type !== "pc") throw new Error("Not a PC");
  const { data } = pc;
  return {
    id: pc.id, name: pc.name, kind: "pc", initiative, hp: data.maxHp ?? 0, maxHp: data.maxHp ?? 0, ac: data.ac,
    sheet: {
      initiativeBonus: data.initiativeBonus, speed: data.speed, passivePerception: data.passives.perception,
      spellSaveDc: data.spellSaveDc, saves: data.saves, notes: data.combatNotes,
    },
    conditions: [],
  };
}

type Creature = (typeof CREATURES)[keyof typeof CREATURES];
function monster(creature: Creature, name: string, extra: Json = {}) {
  const { ref, hp, ac, dexMod, xp } = creature;
  return { id: crypto.randomUUID(), name, kind: "monster", side: "enemy", initiative: 0, hp, maxHp: hp, ac, dexMod, xp,
    ref, conditions: [], ...extra };
}

async function createCombats(api: Api, scope: string, id: Id, entities: Map<string, Entity>) {
  const pcs = [...entities.values()].filter(entity => entity.type === "pc");

  // A finished combat from session 1, with its round log.
  const bandits = [1, 2, 3, 4].map(n => monster(CREATURES.bandit, `${CREATURES.bandit.name} ${n}`, { hp: 0, defeated: true }));
  const captain = monster(CREATURES.banditCaptain, CREATURES.banditCaptain.name,
    { hp: 18, initiative: 16, note: "Huyó hacia Mazmorra 1 en la ronda 3" });
  const finishedRoster = [captain, ...bandits.map((row, index) => ({ ...row, initiative: 12 - index })),
    ...pcs.map((pc, index) => pcCombatant(pc, [14, 17, 9, 19][index]))];
  const created = await api<Versioned>("POST", scope + "/combats",
    { id: id("combat.bandidos"), name: "Bandidos en el camino", combatants: finishedRoster });
  const at = (minutes: number) => new Date(Date.now() - 3 * 3600000 + minutes * 60000).toISOString();
  await api("PUT", `${scope}/combats/${created.id}`, {
    version: created.version, name: "Bandidos en el camino", combatants: finishedRoster, round: 3, activeId: null,
    acted: [], finished: true, log: [
      { at: at(40), text: "Ronda 1: los bandidos salen de detrás del carro." },
      { at: at(45), text: "Ronda 2: PJ Mago derriba a dos bandidos con un hechizo." },
      { at: at(50), text: "Ronda 3: el capitán bandido huye herido." },
    ],
  });

  // Prepared combats for session 2 (initiative 0: the table rolls it when the DM starts them).
  const wolves = [1, 2, 3].map(n => monster(CREATURES.wolf, `${CREATURES.wolf.name} ${n}`));
  const mistWolf = { ...monster(CREATURES.wolf, "Lobo de la niebla", { hp: 22, maxHp: 22, xp: 100 }), entityId: id("mon.lobo") };
  delete (mistWolf as Json).ref;
  await api("POST", scope + "/combats", { id: id("combat.emboscada"), name: "Emboscada en Bosque 1", combatants: [
    mistWolf, ...wolves, monster(CREATURES.wolf, `${CREATURES.wolf.name} 4`, { waiting: true, note: "Llega en la ronda 2" }),
    ...pcs.map(pc => pcCombatant(pc)),
  ] });
  await api("POST", scope + "/combats", { id: id("combat.sala2"), name: "Combate en Sala 2", combatants: [
    monster(CREATURES.cultFanatic, "PNJ Villano", { entityId: id("npc.villano") }),
    ...[1, 2, 3].map(n => monster(CREATURES.cultist, `${CREATURES.cultist.name} ${n}`)),
    ...pcs.map(pc => pcCombatant(pc)),
  ] });
}

type Sessions = ReturnType<typeof demoContent>["sessions"];
const emptyPrep = { characters: "", opening: "", scenes: "", discoveries: "", locations: "", npcs: "", opposition: "", rewards: "" };

async function playSessions(api: Api, scope: string, campaignId: string, id: Id, sessions: Sessions,
  clocks: Map<string, Versioned>) {
  const { session1: one, session2: two, session3: three } = sessions;
  // Notes are dated before the actions below (sale, travel, rest), which the server stamps with the current time.
  const base = Date.now() - 3 * 3600000;
  const at = (minutes: number) => new Date(base + minutes * 60000).toISOString();

  // Created in order: closing session 1 carries its unrevealed clue into the next draft (session 2).
  let first = await api<Versioned>("POST", scope + "/sessions", { id: id("session.1"), name: one.name, prep: one.prep, status: "ready" });
  await api("POST", scope + "/sessions", { id: id("session.2"), name: two.name, prep: { ...emptyPrep, ...two.draftPrep } });

  const clues = discoveries(one.prep.discoveries);
  first = await api<Versioned>("PUT", `${scope}/sessions/${first.id}`, {
    version: first.version, name: one.name, status: "ready", prep: one.prep,
    revealed: one.revealed.map((index, n) => ({ id: clues[index]!.id, at: at(30 + n * 25) })),
    log: one.log.map((text, n) => ({ id: crypto.randomUUID(), at: at(n * 25), text })),
    loot: one.loot.map(({ sourceKey, ...entry }, n) => ({ ...entry, id: crypto.randomUUID(), at: at(55 + n), sourceId: id(sourceKey) })),
    improvised: one.improvised.map(({ locationKey, ...npc }) => ({ ...npc, id: id("npc.improvised"), at: at(80),
      locationId: id(locationKey) })),
    cast: one.cast.map(id),
    combats: one.combats.map(id),
  });

  // A sale at the tavern, written to the session journal and loot ledger.
  const shop = await api<Versioned>("GET", `${scope}/entities/${id(one.sale.shopKey)}`);
  const { shopKey: _, ...sale } = one.sale;
  await api("POST", `${scope}/entities/${shop.id}/sales`, { ...sale, version: shop.version, sessionId: first.id, language: "es" });

  // Travel (weather, watch checks, a clock step and the fair date reached), then a long rest.
  let campaign = await api<Campaign>("GET", "/campaigns/" + campaignId);
  const ritual = clocks.get("clock.ritual")!;
  await api("POST", scope + "/world/calendar/activity", {
    activity: "travel", originId: id("loc.pueblo"), destinationId: id("loc.bosque"), pace: "Ritmo normal",
    version: campaign.version, sessionId: first.id, minutes: 1440, unit: "day", language: "es",
    note: "Siguiendo el rastro de los lobos", weather: true, checks: { watches: 4, chance: 1, die: 6 },
    clocks: [{ id: ritual.id, version: ritual.version }],
  });
  campaign = await api<Campaign>("GET", "/campaigns/" + campaignId);
  await api("POST", scope + "/world/calendar/activity", {
    activity: "longRest", version: campaign.version, sessionId: first.id, minutes: 480, unit: "hour", language: "es",
    note: "Acampada en el linde del bosque",
  });

  first = await api<Versioned>("GET", `${scope}/sessions/${first.id}`);
  await api("POST", `${scope}/sessions/${first.id}/close`, { version: first.version, outcome: one.outcome, nextName: two.name });

  const second = await api<Versioned & { prep: typeof emptyPrep }>("GET", `${scope}/sessions/${id("session.2")}`);
  if (!second.prep.discoveries.includes(sessions.carried)) throw new SeedError("The unrevealed clue was not carried to session 2");
  await api("PUT", `${scope}/sessions/${second.id}`, {
    version: second.version, name: two.name, status: "ready", prep: two.prep, cast: two.cast.map(id), combats: two.combats.map(id),
  });
  await api("POST", scope + "/sessions", { id: id("session.3"), name: three.name, prep: { ...emptyPrep, ...three.prep } });
}
