import { ROUTES, isUuid, newUuid } from "@dmsp/shared";
import { api, ApiRequestError } from "../core/api";
import type { LiveDraftState } from "./live";
import { openSyncStore, storeCampaign, type StoreScope } from "./store";
import type { CampaignSyncState, PendingSession, SessionMutation, StoredCampaign, SyncItem, SyncPage } from "./types";

export type { CampaignSyncState, ImprovisedNpc, LootEntry, PendingSession, SessionData, SessionMutation, SessionPrep, SyncItem, SyncTable } from "./types";

const key = (table: SyncItem["table"], id: string) => `${table}/${id}`;

function assertUuid(value: string, label: string): string {
  if (!isUuid(value)) throw new Error(`Invalid ${label} UUID.`);
  return value;
}

function assertVersion(value: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error("Invalid version.");
  }
  return value;
}

/** UUIDv4 for session creation, including tablets served over LAN HTTP. */
export function newSessionId(): string {
  return newUuid();
}

export interface SyncOptions {
  indexedDB?: IDBFactory;
  databaseName?: string;
  request?: typeof api;
}

export async function openCampaignSync(id: string, options: SyncOptions = {}) {
  const campaignId = assertUuid(id, "campaign");
  const db = await openSyncStore(options.indexedDB ?? indexedDB, options.databaseName ?? "dmsp-campaign-sync");
  const request = options.request ?? api;
  const changePath = ROUTES.sync + "/changes?campaignId=" + campaignId;
  const sessionsPath = ROUTES.sessions.replace(":campaignId", campaignId);
  const campaignKey = key("campaigns", campaignId);
  const read = (scope?: StoreScope) => storeCampaign(db, campaignId, state => state, false, scope);
  /** Queued operations and the cursor need no records: only the ones named in `records` are loaded. */
  const write = <T>(action: (state: StoredCampaign) => T, records: string[] = [], withLive = false) =>
    storeCampaign(db, campaignId, action, true, { records, live: withLive ? undefined : [] });
  const sessionScope = (id: string) => [campaignKey, key("sessions", id)];

  function saveDraft(state: StoredCampaign, mutation: SessionMutation) {
    assertUuid(mutation.id, "session");
    if (mutation.kind !== "create") assertVersion(mutation.version);
    if (state.records[campaignKey]?.record.deletedAt !== null) {
      throw new Error("Sync an active campaign before saving offline changes.");
    }
    if (state.pending.some(entry => entry.mutation.id === mutation.id)) {
      throw new Error("Resolve the existing pending change for this session first.");
    }
    const original = state.records[key("sessions", mutation.id)]?.record;
    if (mutation.kind === "create" ? original : original?.deletedAt !== null || original.version !== mutation.version) {
      throw new Error("The operation does not match the cached session.");
    }
    const operationId = state.nextOperation++;
    state.pending.push({ operationId, mutation });
    return operationId;
  }

  async function pull() {
    for (;;) {
      const { cursor, generation } = await read({ records: [], live: [] });
      let page: SyncPage;
      let replace = !cursor;
      let reset = false;
      try {
        page = await request<SyncPage>(changePath + (cursor ? "&since=" + encodeURIComponent(cursor) : ""), { cache: "no-store" });
      } catch (error) {
        if (!(error instanceof ApiRequestError) || error.code !== "sync_cursor_invalid") throw error;
        page = await request<SyncPage>(changePath, { cache: "no-store" });
        replace = true;
        reset = true;
      }
      const applied = await write(state => {
        if (state.cursor !== cursor || state.generation !== generation) return false;
        if (replace) state.records = {};
        if (reset) {
          state.generation++;
          for (const draft of state.pending) {
            draft.issue = { kind: "checkpoint", message: "Server checkpoint changed. Review before retrying." };
          }
          // The server was restored or replaced. What it lacks was not deleted by anyone, so live edits must not
          // read the old copy's notes as removed, nor trust versions confirmed before.
          delete state.liveAcknowledged;
          for (const draft of Object.values(state.live ?? {}) as LiveDraftState[]) {
            if (draft.base) draft.base = { ...draft.base, log: [], loot: [], improvised: [] } as LiveDraftState["base"];
          }
        }
        for (const item of page.items) {
          if (item.table === "campaigns" ? item.record.id !== campaignId : item.record.campaignId !== campaignId) {
            throw new Error("Sync response contains a record from another campaign.");
          }
          state.records[key(item.table, item.record.id)] = item;
        }
        state.cursor = page.cursor;
        return true;
      }, page.items.map(item => key(item.table, item.record.id)), reset);
      if (applied && !page.hasMore) return;
    }
  }

  async function send(mutation: SessionMutation) {
    const path = sessionsPath + "/" + mutation.id;
    switch (mutation.kind) {
      case "create":
        return request(sessionsPath, { method: "POST", body: JSON.stringify({ ...mutation.data, id: mutation.id }) });
      case "update":
        return request(path, { method: "PUT", body: JSON.stringify({ ...mutation.data, version: mutation.version }) });
      case "delete":
        return request(path + "?version=" + mutation.version, { method: "DELETE" });
    }
  }

  function issue(error: unknown): NonNullable<PendingSession["issue"]> {
    const status = error instanceof ApiRequestError ? error.status : 0;
    const message = error instanceof Error ? error.message : String(error);
    if (status === 404 || status === 409) return { kind: "conflict", message };
    if (status >= 400 && status < 500 && status !== 408 && status !== 429) return { kind: "rejected", message };
    return { kind: "unconfirmed", message };
  }

  async function runSync() {
    await pull();
    const { pending, generation } = await read({ records: [], live: [] });
    let attempted = false;
    for (const draft of pending) {
      if (draft.issue) continue;
      const current = await read({ records: [campaignKey], live: [] });
      if (current.generation !== generation) break;
      if (!current.pending.some(entry => entry.operationId === draft.operationId && !entry.issue)) continue;
      if (current.records[campaignKey]?.record.deletedAt !== null) {
        await write(state => {
          const entry = state.pending.find(item => item.operationId === draft.operationId);
          if (entry && state.generation === generation) entry.issue = { kind: "conflict", message: "Campaign was deleted." };
        });
        continue;
      }
      let failure: PendingSession["issue"];
      attempted = true;
      try {
        await send(draft.mutation);
      } catch (error) {
        failure = issue(error);
      }
      await write(state => {
        if (state.generation !== generation) return;
        const entry = state.pending.find(item => item.operationId === draft.operationId);
        if (!entry) return;
        if (failure) entry.issue = failure;
        else state.pending = state.pending.filter(item => item.operationId !== draft.operationId);
      });
      if (failure?.kind === "unconfirmed") break;
    }
    if (attempted) await pull();
    return read();
  }

  let syncing: Promise<CampaignSyncState> | undefined;
  return {
    /** The whole local copy, or only the records named by `records` (`table/id`). */
    read: (records?: string[]): Promise<CampaignSyncState> => read(records && { records, live: [] }),
    enqueue(mutation: SessionMutation): Promise<number> {
      return write(state => saveDraft(state, mutation), sessionScope(mutation.id));
    },
    resolve(operationId: number, decision: "retry" | "discard" | SessionMutation): Promise<void> {
      return write(state => {
        const draft = state.pending.find(item => item.operationId === operationId);
        if (!draft?.issue) throw new Error("This operation has no recorded issue.");
        if (decision === "retry") {
          if (draft.issue.kind !== "unconfirmed") throw new Error("Review and enqueue an updated operation instead.");
          delete draft.issue;
          return;
        }
        state.pending = state.pending.filter(item => item !== draft);
        if (decision !== "discard") saveDraft(state, decision);
      }, typeof decision === "object" ? sessionScope(decision.id) : []);
    },
    sync(): Promise<CampaignSyncState> {
      syncing ??= runSync().finally(() => { syncing = undefined; });
      return syncing;
    },
    close: () => db.close(),
  };
}

export type CampaignSync = Awaited<ReturnType<typeof openCampaignSync>>;
