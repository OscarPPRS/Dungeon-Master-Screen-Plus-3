import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openLiveStore } from "./live.js";
import { liveHub, type LiveHub } from "./live-hub.js";
import type { LiveRecord } from "./types.js";

const campaignId = "5f1d1f43-2a8f-4c1e-9a4e-3c1f8fb0a001";
const record = {
  id: "5f1d1f43-2a8f-4c1e-9a4e-3c1f8fb0a002", campaignId, createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:10:00.000Z", version: 1, deletedAt: null, hp: 10,
};
const key = "combats/" + record.id;
let hub: LiveHub;
let release: () => void;

async function settle() {
  for (let index = 0; index < 60; index++) await new Promise(resolve => setImmediate(resolve));
}
async function pass(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("localStorage", {});
  hub = liveHub(campaignId);
  release = hub.acquire();
  await hub.store();
  await settle();
});

afterEach(async () => {
  release();
  await pass(2_000);
  expect(liveHub(campaignId)).not.toBe(hub);
  liveHub(campaignId).acquire()();
  await pass(2_000);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("reads nothing while idle, and only the changed records after a write from any store", async () => {
  const store = await hub.store();
  const read = vi.spyOn(store, "read");
  const notified = vi.fn();
  hub.subscribe(notified);
  await pass(60_000);
  expect(read).not.toHaveBeenCalled();
  expect(notified).not.toHaveBeenCalled();

  const other = await openLiveStore(campaignId);
  const second = { ...record, id: "second" };
  await other.remember("combats", [record, second]);
  await settle();
  expect(read.mock.calls).toEqual([[[key, "combats/second"]]]);
  const rows = hub.rows("combats");
  expect(rows[record.id]).toMatchObject({ hp: 10 });

  await other.remember("combats", [{ ...record, version: 2, hp: 4 } as LiveRecord]);
  other.close();
  await settle();
  expect(hub.rows("combats")[record.id]).toMatchObject({ hp: 4 });
  expect(hub.rows("combats").second).toBe(rows.second);
});

it("sends edits when the server answers and stops retrying once nothing is pending", async () => {
  const flush = vi.spyOn(await hub.store(), "flush");
  let online = false;
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (!online) throw new TypeError("offline");
    const body = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ ...body, version: body.version + 1 }));
  }));
  const saved = vi.fn();
  const write = hub.edit("combats", record, false, saved);
  expect(hub.rows("combats")[record.id]).toBe(record);
  await write;
  await settle();
  expect(saved).toHaveBeenCalledOnce();
  expect(hub.state).toMatchObject({ pending: 1, status: "offline", unsaved: {} });
  const attempts = flush.mock.calls.length;
  await pass(5_000);
  expect(flush.mock.calls.length).toBeGreaterThan(attempts);

  online = true;
  await pass(5_000);
  expect(hub.state).toMatchObject({ pending: 0, status: "idle" });
  expect(hub.rows("combats")[record.id]).toMatchObject({ version: 2 });
  const done = flush.mock.calls.length;
  await pass(60_000);
  expect(flush.mock.calls.length).toBe(done);
});

it("keeps an edit on screen when the device cannot store it, and stores it on the next try", async () => {
  vi.stubGlobal("fetch", async () => { throw new TypeError("offline"); });
  const queue = vi.spyOn(await hub.store(), "queue").mockRejectedValueOnce(new Error("Disk busy"));
  const saved = vi.fn();
  await expect(hub.edit("combats", record, false, saved)).rejects.toThrow("Disk busy");
  await settle();
  expect(hub.state.status).toBe("error");
  expect(hub.rows("combats")[record.id]).toBe(record);
  expect(saved).not.toHaveBeenCalled();
  await pass(5_000);
  expect(queue).toHaveBeenCalledTimes(2);
  expect(saved).toHaveBeenCalledOnce();
  expect(hub.state).toMatchObject({ pending: 1, unsaved: {} });
});
