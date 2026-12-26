import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiRequestError, type api } from "../core/api.js";
import { openCampaignSync } from "./index.js";
import { openLiveStore, type LiveDraftState } from "./live.js";
import { openSyncStore, readCampaignRecords, storeCampaign } from "./store.js";
import type { StoredCampaign } from "./types.js";

const campaignId = "8a924343-85c6-437a-83e4-704e1eff8f85";
const otherId = "5f1d1f43-2a8f-4c1e-9a4e-3c1f8fb0a001";
const at = "2026-01-01T00:10:00.000Z";
const record = (id: string, fields: object = {}) =>
  ({ id, campaignId, createdAt: at, updatedAt: at, version: 1, deletedAt: null, ...fields });
const note = { id: "note", at, text: "The ferryman lied about the toll" };

/** A campaign as the first release stored it: one object with records and unsent edits together. */
function versionOne(): StoredCampaign {
  const session = record("session", { name: "Low tide", log: [] });
  return {
    cursor: "12.12." + "a".repeat(64), generation: 2, nextOperation: 9,
    records: {
      ["campaigns/" + campaignId]: { table: "campaigns", record: record(campaignId, { name: "Salt Marsh" }) },
      "sessions/session": { table: "sessions", record: session },
      "combats/fight": { table: "combats", record: record("fight", { hp: 9 }) },
      "entities/npc": { table: "entities", record: record("npc", { name: "Orla", body: "x".repeat(5000) }) },
    },
    pending: [{ operationId: 4, mutation: { kind: "delete", id: otherId, version: 0 }, issue: { kind: "conflict", message: "Changed" } }],
    live: {
      "sessions/session": { table: "sessions", create: false, revision: 7, base: session, removedListIds: { loot: ["ring"] },
        record: { ...session, log: [note] } } as LiveDraftState,
      "combats/fight": { table: "combats", create: false, revision: 8, record: record("fight", { hp: 3 }) },
    },
    liveAcknowledged: { "combats/fight": 1 },
  };
}

async function installVersionOne(factory: IDBFactory, campaigns: Record<string, unknown>) {
  await new Promise<void>((resolve, reject) => {
    const request = factory.open("dmsp-campaign-sync", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("campaigns");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("campaigns", "readwrite");
      for (const [id, state] of Object.entries(campaigns)) tx.objectStore("campaigns").put(state, id);
      tx.oncomplete = () => { db.close(); resolve(); };
    };
  });
}

let factory: IDBFactory;
beforeEach(() => {
  factory = new IDBFactory();
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", new Proxy({
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  }, { ownKeys: () => [...values.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }));
  vi.stubGlobal("indexedDB", factory);
});
afterEach(() => vi.unstubAllGlobals());

it("upgrades a tablet's database keeping prepared campaigns, unsent edits and queued operations", async () => {
  const before = versionOne();
  const neverPrepared = { generation: 0, nextOperation: 2, records: {}, pending: [], live: {
    "sessions/draft": { table: "sessions", create: true, revision: 1, record: { ...record("draft"), campaignId: otherId, log: [note] } },
  } };
  await installVersionOne(factory, { [campaignId]: before, [otherId]: neverPrepared });

  const store = await openSyncStore(factory, "dmsp-campaign-sync");
  expect(await storeCampaign(store, campaignId, state => state, false)).toEqual(before);
  expect(await storeCampaign(store, otherId, state => state, false)).toEqual(neverPrepared);
  expect((await readCampaignRecords(store)).map(item => item.record.name)).toEqual(["Salt Marsh"]);
  store.close();

  // The unsent note then reaches the server from the upgraded store, and nothing else is lost.
  const request = vi.fn(async (_path: string, init?: RequestInit) => ({ ...JSON.parse(String(init?.body)), version: 2 }));
  const live = await openLiveStore(campaignId, { indexedDB: factory, request: request as typeof api });
  await live.flush();
  expect(request.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: "session", log: [note] }), expect.objectContaining({ id: "fight", hp: 3 }),
  ]));
  const after = await live.read();
  expect(after.live).toEqual({});
  expect(after.records["sessions/session"]?.record).toMatchObject({ version: 2, log: [note] });
  expect(after.records["entities/npc"]).toEqual(before.records["entities/npc"]);
  expect(after.pending).toEqual(before.pending);
  live.close();
});

it("leaves the old database untouched when the upgrade fails", async () => {
  const before = versionOne();
  await installVersionOne(factory, { [campaignId]: before });
  const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => { throw new DOMException("Disk full", "QuotaExceededError"); });
  await expect(openSyncStore(factory, "dmsp-campaign-sync")).rejects.toBeTruthy();
  put.mockRestore();
  const store = await openSyncStore(factory, "dmsp-campaign-sync");
  expect(await storeCampaign(store, campaignId, state => state, false)).toEqual(before);
  store.close();
});

it("saves a live edit without rewriting the rest of the campaign", async () => {
  await installVersionOne(factory, { [campaignId]: versionOne() });
  const live = await openLiveStore(campaignId, { indexedDB: factory });
  const put = vi.spyOn(IDBObjectStore.prototype, "put");
  await live.queue("combats", record("fight", { hp: 1, updatedAt: "2026-01-01T00:20:00.000Z" }));
  expect(put.mock.calls.map(([, key]) => key)).toEqual([[campaignId, "combats/fight"], campaignId]);
  expect(JSON.stringify(put.mock.calls).length).toBeLessThan(2000);
  // Repeating what the server already sent writes nothing.
  put.mockClear();
  await live.remember("combats", [record("fight", { hp: 9 })]);
  expect(put).not.toHaveBeenCalled();
  put.mockRestore();
  live.close();
});

it("keeps notes the server lost when it was restored from an older copy", async () => {
  const session = (version: number, log: object[], fields: object = {}) => record("session", { name: "Low tide", version, log, ...fields });
  const old = { id: "old", at, text: "Confirmed before the restore" };
  await installVersionOne(factory, { [campaignId]: { ...versionOne(), pending: [], liveAcknowledged: { "sessions/session": 5 },
    records: { ["campaigns/" + campaignId]: versionOne().records["campaigns/" + campaignId],
      "sessions/session": { table: "sessions", record: session(5, [old]) } },
    live: { "sessions/session": { table: "sessions", create: false, revision: 3, base: session(5, [old]), record: session(5, [old, note]) } } } });
  const restored = session(2, []);
  let sent: { log: object[] } | undefined;
  const request = (async (path: string, init?: RequestInit) => {
    if (path.includes("&since=")) throw new ApiRequestError(409, "sync_cursor_invalid", "Checkpoint gone");
    if (path.startsWith("/sync/")) return { cursor: null, hasMore: false, items: [
      { table: "campaigns", record: record(campaignId) }, { table: "sessions", record: restored }] };
    if (init?.method !== "PUT") return restored;
    const body = JSON.parse(String(init.body));
    if (body.version !== 2) throw new ApiRequestError(409, "version_conflict", "Version conflict");
    sent = body;
    return { ...body, version: 3 };
  }) as typeof api;
  const sync = await openCampaignSync(campaignId, { indexedDB: factory, request });
  await sync.sync();
  sync.close();
  const live = await openLiveStore(campaignId, { indexedDB: factory, request });
  await live.flush();
  expect(sent?.log).toEqual([old, note]);
  live.close();
});

it("recovers the readable journal entries and sets a damaged one aside", async () => {
  const prefix = `dmsp.live-journal.${campaignId}.`;
  localStorage.setItem(prefix + "sessions.broken", '{"table":"sessions","record":{"id":"bro');
  localStorage.setItem(prefix + "combats.fight", JSON.stringify({ table: "combats", record: record("fight", { hp: 2 }), create: false }));
  const live = await openLiveStore(campaignId);
  expect((await live.read()).live?.["combats/fight"]?.record).toMatchObject({ hp: 2 });
  expect(Object.keys(localStorage)).toEqual(["dmsp.live-journal-damaged.sessions.broken"]);
  live.close();
});
