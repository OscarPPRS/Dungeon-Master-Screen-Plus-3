import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it, vi } from "vitest";
import { ApiRequestError, type api } from "../src/core/api.js";
import { openLiveStore, type LiveDraftState } from "../src/sync/live.js";

const campaignId = "8a924343-85c6-437a-83e4-704e1eff8f85";
const sessionId = "11111111-1111-4111-8111-111111111111";
const combatId = "22222222-2222-4222-8222-222222222222";

const emptyPrep = {
  characters: "",
  opening: "",
  scenes: "",
  discoveries: "",
  locations: "",
  npcs: "",
  opposition: "",
  rewards: "",
};

function makeSession(overrides: Record<string, unknown> = {}) {
  return {
    id: sessionId,
    campaignId,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:10:00.000Z",
    version: 3,
    deletedAt: null,
    name: "Bridge Crossing",
    status: "ready",
    prep: { ...emptyPrep, opening: "Base opening", scenes: "Base scenes" },
    revealed: [] as { id: string; at: string }[],
    log: [] as { id: string; at: string; text: string }[],
    loot: [] as { id: string; at: string; item: string }[],
    improvised: [] as { id: string; at: string; name: string }[],
    cast: ["npc-1"],
    combats: ["cmb-1"],
    ...overrides,
  };
}

describe("live conflict resolution", () => {
  it("does not resurrect locally deleted loot, improvised NPCs, or log entries on 409 conflict", async () => {
    const at = "2026-01-01T00:00:00.000Z";
    const base = makeSession({
      log: [
        { id: "log-keep", at, text: "Kept" },
        { id: "log-del", at, text: "Undone NPC log" },
      ],
      loot: [
        { id: "loot-keep", at, item: "Rope" },
        { id: "loot-del", at, item: "Cursed ring" },
      ],
      improvised: [{ id: "npc-del", at, name: "Bram" }],
    });
    const local = makeSession({
      updatedAt: "2026-01-01T00:12:00.000Z",
      log: [
        { id: "log-keep", at, text: "Kept" },
        { id: "log-local", at: "2026-01-01T00:12:00.000Z", text: "New local note" },
      ],
      loot: [{ id: "loot-keep", at, item: "Rope" }],
      improvised: [],
    });
    const remote = makeSession({
      version: 4,
      updatedAt: "2026-01-01T00:15:00.000Z",
      log: [
        ...base.log,
        { id: "log-remote", at: "2026-01-01T00:15:00.000Z", text: "Remote note" },
      ],
      loot: [
        ...base.loot,
        { id: "loot-remote", at: "2026-01-01T00:15:00.000Z", item: "Lantern" },
      ],
      improvised: [...base.improvised],
    });

    const request = vi.fn<typeof api>()
      .mockRejectedValueOnce(new ApiRequestError(409, "version_conflict", "Version conflict"))
      .mockResolvedValueOnce(remote)
      .mockImplementationOnce(async (_path, init) => ({ ...JSON.parse(String(init?.body)), version: 5 }));

    const store = await openLiveStore(campaignId, { indexedDB: new IDBFactory(), request: request as typeof api });
    await store.remember("sessions", [base]);
    await store.queue("sessions", local);
    await store.flush();

    expect(request).toHaveBeenCalledTimes(3);
    const sent = JSON.parse(String(request.mock.calls[2]![1]?.body));
    expect(sent.log.map((e: { id: string }) => e.id)).toEqual(["log-keep", "log-remote", "log-local"]);
    expect(sent.loot.map((e: { id: string }) => e.id)).toEqual(["loot-keep", "loot-remote"]);
    expect(sent.improvised).toEqual([]);
    expect((await store.read()).live).toEqual({});
    store.close();
  });

  it("does not resurrect remotely deleted shop sale entries when local still holds the base copy", async () => {
    const at = "2026-01-01T00:00:00.000Z";
    const base = makeSession({
      log: [{ id: "sale-log", at, text: "Sold Healing Potion" }],
      loot: [{ id: "sale-loot", at, item: "Healing Potion" }],
    });
    const local = makeSession({
      updatedAt: "2026-01-01T00:12:00.000Z",
      log: [
        { id: "sale-log", at, text: "Sold Healing Potion" },
        { id: "tablet-note", at: "2026-01-01T00:12:00.000Z", text: "Party entered the crypt" },
      ],
      loot: [{ id: "sale-loot", at, item: "Healing Potion" }],
    });
    const remote = makeSession({
      version: 4,
      updatedAt: "2026-01-01T00:11:00.000Z",
      log: [],
      loot: [],
    });

    const request = vi.fn<typeof api>()
      .mockRejectedValueOnce(new ApiRequestError(409, "version_conflict", "Version conflict"))
      .mockResolvedValueOnce(remote)
      .mockImplementationOnce(async (_path, init) => ({ ...JSON.parse(String(init?.body)), version: 5 }));

    const store = await openLiveStore(campaignId, { indexedDB: new IDBFactory(), request: request as typeof api });
    await store.remember("sessions", [base]);
    await store.queue("sessions", local);
    await store.flush();

    const sent = JSON.parse(String(request.mock.calls[2]![1]?.body));
    expect(sent.log.map((e: { id: string }) => e.id)).toEqual(["tablet-note"]);
    expect(sent.loot).toEqual([]);
    store.close();
  });

  it("preserves local session fields (name, status, prep, cast, combats) when local wins on 409 conflict", async () => {
    const base = makeSession();
    const local = makeSession({
      updatedAt: "2026-01-01T00:20:00.000Z",
      name: "Ambush at the Bridge",
      status: "draft",
      prep: { ...base.prep, opening: "Local opening", scenes: "Local scenes" },
      cast: ["npc-1", "npc-2"],
      combats: ["cmb-1", "cmb-2"],
      revealed: [{ id: "clue-1", at: "2026-01-01T00:20:00.000Z" }],
    });
    const remote = makeSession({
      version: 4,
      updatedAt: "2026-01-01T00:15:00.000Z",
      name: "Older PC Rename",
      prep: { ...base.prep, opening: "Older PC opening", rewards: "PC reward note" },
      log: [{ id: "pc-log", at: "2026-01-01T00:15:00.000Z", text: "PC log" }],
    });

    const request = vi.fn<typeof api>()
      .mockRejectedValueOnce(new ApiRequestError(409, "version_conflict", "Version conflict"))
      .mockResolvedValueOnce(remote)
      .mockImplementationOnce(async (_path, init) => ({ ...JSON.parse(String(init?.body)), version: 5 }));

    const store = await openLiveStore(campaignId, { indexedDB: new IDBFactory(), request: request as typeof api });
    await store.remember("sessions", [base]);
    await store.queue("sessions", local);
    await store.flush();

    const sent = JSON.parse(String(request.mock.calls[2]![1]?.body));
    expect(sent).toMatchObject({
      name: "Ambush at the Bridge",
      status: "draft",
      cast: ["npc-1", "npc-2"],
      combats: ["cmb-1", "cmb-2"],
      revealed: [{ id: "clue-1", at: "2026-01-01T00:20:00.000Z" }],
      version: 4,
    });
    expect(sent.prep).toMatchObject({
      opening: "Local opening",
      scenes: "Local scenes",
      rewards: "PC reward note",
    });
    expect(sent.log.map((e: { id: string }) => e.id)).toEqual(["pc-log"]);
    store.close();
  });

  it("updates pending version and liveAcknowledged when an in-flight edit happens during a remote-wins list merge", async () => {
    const at = "2026-01-01T00:00:00.000Z";
    const base = makeSession({ version: 3, updatedAt: at, loot: [] });
    const firstEdit = makeSession({
      version: 3,
      updatedAt: "2026-01-01T00:01:00.000Z",
      loot: [{ id: "l1", at, item: "Silver ring" }],
    });
    const remote = makeSession({
      version: 4,
      updatedAt: "2026-01-01T00:10:00.000Z", // remote is newer (remoteWins = true)
      loot: [{ id: "l0", at, item: "Map" }],
    });
    const inFlightEdit = makeSession({
      version: 3,
      updatedAt: "2026-01-01T00:12:00.000Z",
      loot: [
        { id: "l1", at, item: "Silver ring" },
        { id: "l2", at: "2026-01-01T00:12:00.000Z", item: "Key" },
      ],
    });

    let finishMergePut!: (value: unknown) => void;
    let mergePutStarted!: () => void;
    const started = new Promise<void>(resolve => { mergePutStarted = resolve; });

    const request = vi.fn<typeof api>()
      .mockRejectedValueOnce(new ApiRequestError(409, "version_conflict", "Version conflict"))
      .mockResolvedValueOnce(remote)
      .mockImplementationOnce((_path, init) => {
        const payload = JSON.parse(String(init?.body));
        mergePutStarted();
        return new Promise(resolve => {
          finishMergePut = () => resolve({ ...payload, version: 5 });
        });
      })
      .mockImplementationOnce(async (_path, init) => ({ ...JSON.parse(String(init?.body)), version: 6 }));

    const store = await openLiveStore(campaignId, { indexedDB: new IDBFactory(), request: request as typeof api });
    await store.remember("sessions", [base]);
    await store.queue("sessions", firstEdit);

    const flushing = store.flush();
    await started;
    // User edits again while the conflict-merge PUT is in flight.
    await store.queue("sessions", inFlightEdit);
    finishMergePut(undefined);
    await flushing;

    expect(request).toHaveBeenCalledTimes(4);
    const followUp = JSON.parse(String(request.mock.calls[3]![1]?.body));
    expect(followUp.version).toBe(5);
    expect(followUp.loot.map((e: { id: string }) => e.id)).toEqual(["l0", "l1", "l2"]);
    const state = await store.read();
    expect(state.live).toEqual({});
    expect(state.liveAcknowledged?.["sessions/" + sessionId]).toBe(6);
    store.close();
  });

  it("rebases pending version after a remote-wins no-write conflict when an edit arrives in flight", async () => {
    const base = {
      id: combatId,
      campaignId,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:10:00.000Z",
      version: 1,
      deletedAt: null,
      hp: 10,
    };
    const remote = { ...base, version: 2, updatedAt: "2026-01-01T00:15:00.000Z", hp: 9 };
    let finishGet!: () => void;
    let getStarted!: () => void;
    const started = new Promise<void>(resolve => { getStarted = resolve; });

    const request = vi.fn<typeof api>()
      .mockRejectedValueOnce(new ApiRequestError(409, "version_conflict", "Version conflict"))
      .mockImplementationOnce(() => {
        getStarted();
        return new Promise(resolve => { finishGet = () => resolve(remote); });
      })
      .mockImplementationOnce(async (_path, init) => ({ ...JSON.parse(String(init?.body)), version: 3 }));

    const store = await openLiveStore(campaignId, { indexedDB: new IDBFactory(), request: request as typeof api });
    await store.queue("combats", base);
    const flushing = store.flush();
    await started;
    await store.queue("combats", { ...base, updatedAt: "2026-01-01T00:20:00.000Z", hp: 5 });
    finishGet();
    await flushing;

    expect(request).toHaveBeenCalledTimes(3);
    expect(JSON.parse(String(request.mock.calls[2]![1]?.body))).toMatchObject({ hp: 5, version: 2 });
    store.close();
  });

  it("marks 409 session_closed as a terminal issue, stops retrying, and allows discarding", async () => {
    const session = makeSession({
      log: [{ id: "unsaved-1", at: "2026-01-01T00:12:00.000Z", text: "Important note" }],
    });
    const combat = {
      id: combatId,
      campaignId,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:10:00.000Z",
      version: 1,
      deletedAt: null,
      hp: 8,
    };

    const request = vi.fn<typeof api>().mockImplementation(async (path, init) => {
      if (path.includes("/sessions/")) {
        throw new ApiRequestError(409, "session_closed", "Session is closed.");
      }
      return { ...JSON.parse(String(init?.body)), version: 2 };
    });

    const store = await openLiveStore(campaignId, { indexedDB: new IDBFactory(), request: request as typeof api });
    await store.queue("sessions", session);
    await store.queue("combats", combat);

    await store.flush();
    const afterFirst = await store.read();
    const stuck = afterFirst.live?.["sessions/" + sessionId] as LiveDraftState | undefined;
    expect(stuck?.issue).toEqual({ kind: "session_closed", message: "Session is closed." });
    expect(afterFirst.live?.["combats/" + combatId]).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(2);

    // Subsequent flushes must NOT retry the closed session.
    await store.flush();
    await store.flush();
    expect(request).toHaveBeenCalledTimes(2);

    // Discarding removes the stuck draft cleanly.
    await store.discard("sessions", sessionId);
    expect((await store.read()).live).toEqual({});
    store.close();
  });

  it("marks 404 not_found as a terminal issue without retrying", async () => {
    const session = makeSession();
    const request = vi.fn<typeof api>().mockRejectedValue(new ApiRequestError(404, "not_found", "Session not found."));

    const store = await openLiveStore(campaignId, { indexedDB: new IDBFactory(), request: request as typeof api });
    await store.queue("sessions", session);
    await store.flush();

    const state = await store.read();
    const stuck = state.live?.["sessions/" + sessionId] as LiveDraftState | undefined;
    expect(stuck?.issue).toEqual({ kind: "not_found", message: "Session not found." });
    expect(request).toHaveBeenCalledTimes(1);

    await store.flush();
    expect(request).toHaveBeenCalledTimes(1);

    await store.discard("sessions", sessionId);
    expect((await store.read()).live).toEqual({});
    store.close();
  });
});
