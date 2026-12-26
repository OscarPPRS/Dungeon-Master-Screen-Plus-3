import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { expect, it, vi } from "vitest";
import { ApiRequestError, api } from "../core/api.js";
import { journalLiveEdit, openLiveStore } from "./live.js";

const campaignId = "8a924343-85c6-437a-83e4-704e1eff8f85";
const record = {
  id: campaignId, campaignId, createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:10:00.000Z", version: 1, deletedAt: null, hp: 10,
};
const key = "combats/" + record.id;

it("coalesces repeated offline changes durably and sends the latest snapshot once", async () => {
  const indexedDB = new IDBFactory();
  const request = vi.fn<typeof api>().mockRejectedValueOnce(new TypeError("offline"));
  const options = { request: request as typeof api, indexedDB };
  const initial = await openLiveStore(campaignId, options);
  await initial.queue("combats", record);
  await expect(initial.flush()).rejects.toThrow("offline");
  await initial.queue("combats", { ...record, hp: 9 });
  await initial.queue("combats", { ...record, hp: 8 });
  initial.close();

  const reopened = await openLiveStore(campaignId, options);
  expect(Object.keys((await reopened.read()).live ?? {})).toEqual([key]);
  request.mockResolvedValueOnce({ ...record, hp: 8, version: 2 });
  await reopened.flush();
  expect(request).toHaveBeenLastCalledWith(expect.stringContaining(key), expect.objectContaining({
    method: "PUT", body: expect.stringContaining('"hp":8'),
  }));
  expect((await reopened.read()).live).toEqual({});
  reopened.close();
});

it("keeps a second edit queued while the first PUT is in flight and rebases its version", async () => {
  let complete!: (value: unknown) => void;
  let sending!: () => void;
  const started = new Promise<void>(resolve => { sending = resolve; });
  const request = vi.fn<typeof api>()
    .mockImplementationOnce(() => new Promise(resolve => { complete = resolve; sending(); }))
    .mockResolvedValueOnce({ ...record, version: 3 });
  const store = await openLiveStore(campaignId, { indexedDB: new IDBFactory(), request: request as typeof api });
  await store.queue("combats", record);
  const flush = store.flush();
  await started;
  await store.queue("combats", { ...record, hp: 7 });
  complete({ ...record, version: 2 });
  await flush;
  expect(JSON.parse(String(request.mock.calls[1]![1]?.body))).toMatchObject({ hp: 7, version: 2 });
  expect((await store.read()).live).toEqual({});
  store.close();
});

it("keeps the newer server snapshot when a version conflict resolves against an older local edit", async () => {
  const remote = { ...record, version: 2, updatedAt: "2026-01-01T00:15:00.000Z" };
  const request = vi.fn<typeof api>()
    .mockRejectedValueOnce(new ApiRequestError(409, "version_conflict", "Version conflict"))
    .mockResolvedValueOnce(remote);
  const store = await openLiveStore(campaignId, { indexedDB: new IDBFactory(), request: request as typeof api });
  await store.queue("combats", record);
  await store.flush();
  expect((await store.read()).records[key]?.record).toEqual(remote);
  expect(request).toHaveBeenCalledTimes(2);
  store.close();
});

it("recovers a journaled edit after a page exits before its IndexedDB write", async () => {
  const values: Record<string, string> = {};
  const memoryStorage = Object.assign(values, {
    getItem: (key: string) => values[key] ?? null,
    setItem: (key: string, value: string) => { values[key] = value; },
    removeItem: (key: string) => { delete values[key]; },
  });
  vi.stubGlobal("localStorage", memoryStorage);
  vi.stubGlobal("indexedDB", new IDBFactory());
  try {
    journalLiveEdit("combats", record, false);
    const store = await openLiveStore(campaignId);
    expect((await store.read()).live?.[key]?.record).toEqual(record);
    expect(memoryStorage.getItem(`dmsp.live-journal.${campaignId}.combats.${record.id}`)).toBeNull();
    store.close();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("merges both sides of a session log on conflict and keeps the newer local reveal", async () => {
  const session = { ...record, version: 3, name: "Bridge", revealed: [], log: [{ id: "a", at: record.updatedAt, text: "Local" }] };
  const remote = { ...record, version: 4, updatedAt: "2026-01-01T00:05:00.000Z", name: "Renamed",
    log: [{ id: "b", at: record.updatedAt, text: "Remote" }] };
  const request = vi.fn<typeof api>()
    .mockRejectedValueOnce(new ApiRequestError(409, "version_conflict", "Version conflict"))
    .mockResolvedValueOnce(remote)
    .mockImplementationOnce(async (_path, init) => ({ ...JSON.parse(String(init?.body)), version: 5 }));
  const store = await openLiveStore(campaignId, { indexedDB: new IDBFactory(), request: request as typeof api });
  await store.queue("sessions", { ...session, revealed: [{ id: "clue", at: session.updatedAt }] } as typeof record);
  await store.flush();
  const sent = JSON.parse(String(request.mock.calls[2]![1]?.body));
  expect(sent).toMatchObject({ name: "Renamed", version: 4, revealed: [{ id: "clue" }] });
  expect(sent.log.map((entry: { id: string }) => entry.id)).toEqual(["b", "a"]);
  expect((await store.read()).live).toEqual({});
  store.close();
});

it("keeps loot and improvised NPCs recorded offline when the remote session is newer", async () => {
  const at = record.updatedAt;
  const local = { ...record, version: 3, updatedAt: "2026-01-01T00:01:00.000Z",
    loot: [{ id: "l1", at, item: "Silver ring" }], improvised: [{ id: "n1", at, name: "Mara" }] };
  const remote = { ...record, version: 4, loot: [{ id: "l0", at, item: "Map" }] };
  const request = vi.fn<typeof api>()
    .mockRejectedValueOnce(new ApiRequestError(409, "version_conflict", "Version conflict"))
    .mockResolvedValueOnce(remote)
    .mockImplementationOnce(async (_path, init) => ({ ...JSON.parse(String(init?.body)), version: 5 }));
  const store = await openLiveStore(campaignId, { indexedDB: new IDBFactory(), request: request as typeof api });
  await store.queue("sessions", local as typeof record);
  await store.flush();
  const sent = JSON.parse(String(request.mock.calls[2]![1]?.body));
  expect(sent.loot.map((entry: { id: string }) => entry.id)).toEqual(["l0", "l1"]);
  expect(sent.improvised.map((entry: { id: string }) => entry.id)).toEqual(["n1"]);
  store.close();
});

it("creates an encounter made offline with POST, then sends later edits with PUT", async () => {
  const request = vi.fn<typeof api>()
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce({ ...record, version: 1 })
    .mockResolvedValueOnce({ ...record, hp: 4, version: 2 });
  const store = await openLiveStore(campaignId, { indexedDB: new IDBFactory(), request: request as typeof api });
  await store.queue("combats", { ...record, version: 0 }, true);
  await expect(store.flush()).rejects.toThrow("offline");
  await store.queue("combats", { ...record, version: 0, hp: 4 });
  expect(Object.keys((await store.read()).live ?? {})).toHaveLength(1);
  await store.flush();
  expect(request.mock.calls[1]![1]).toMatchObject({ method: "POST" });
  expect(request.mock.calls[2]![1]).toMatchObject({ method: "PUT", body: expect.stringContaining('"hp":4') });
  expect((await store.read()).live).toEqual({});
  store.close();
});
