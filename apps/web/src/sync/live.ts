import { ROUTES } from "@dmsp/shared";
import { api, ApiRequestError } from "../core/api.js";
import type { SyncOptions } from "./index.js";
import { openSyncStore, storeCampaign } from "./store.js";
import type { LiveDraft, LiveRecord, LiveTable, SyncItem } from "./types.js";

const flushing = new Map<string, Promise<void>>();

interface JournalEntry {
  table: LiveTable;
  record: LiveRecord;
  create: boolean;
}

function journalKey(campaignId: string, table: LiveTable, id: string) {
  return `dmsp.live-journal.${campaignId}.${table}.${id}`;
}

/** Keep the last edit across a page exit while the IndexedDB transaction is committing. */
export function journalLiveEdit(table: LiveTable, record: LiveRecord, create: boolean) {
  const key = journalKey(record.campaignId, table, record.id);
  try {
    const old = localStorage.getItem(key);
    const previous: JournalEntry | undefined = old ? JSON.parse(old) : undefined;
    const value = JSON.stringify({ table, record, create: previous?.create || create });
    localStorage.setItem(key, value);
    return () => {
      if (localStorage.getItem(key) === value) localStorage.removeItem(key);
    };
  } catch {
    // IndexedDB is the primary store, including when synchronous storage is unavailable or full.
    return () => {};
  }
}

export async function openLiveStore(campaignId: string, options: SyncOptions = {}) {
  const name = options.databaseName ?? "dmsp-campaign-sync";
  const db = await openSyncStore(options.indexedDB ?? indexedDB, name);
  const request = options.request ?? api;
  const read = () => storeCampaign(db, campaignId, state => state, false);

  async function queue<T extends LiveRecord>(table: LiveTable, record: T, create = false) {
    if (record.campaignId !== campaignId) throw new Error("Campaign mismatch.");
    await storeCampaign(db, campaignId, state => {
      const key = table + "/" + record.id;
      const previous = state.live?.[key];
      if (previous && previous.record.updatedAt > record.updatedAt) return;
      const cached = state.records[key]?.record;
      const acknowledged = state.liveAcknowledged?.[key];
      const version = previous?.record.version ??
        (cached && acknowledged === cached.version && cached.version === record.version + 1 ? cached.version : record.version);
      (state.live ??= {})[key] = {
        table, record: { ...record, version }, create: previous?.create ?? create, revision: state.nextOperation++,
      };
    }, true);
  }

  async function remember(table: LiveTable, records: readonly LiveRecord[]) {
    await storeCampaign(db, campaignId, state => {
      for (const record of records) {
        if (record.campaignId !== campaignId) continue;
        const key = table + "/" + record.id;
        const previous = state.records[key]?.record;
        if (!previous || previous.version <= record.version) {
          state.records[key] = { table, record: record as SyncItem["record"] };
        }
      }
    }, true);
  }

  /** Union by id of the append-only lists (journal, loot, improvised NPCs) so neither side loses an addition. */
  function mergeLists(remote: LiveRecord, local: LiveRecord) {
    type Entry = { id?: string; at: string; text?: string };
    const key = (entry: Entry) => entry.id ?? JSON.stringify([entry.at, entry.text]);
    let added = false;
    const merged: Record<string, Entry[]> = {};
    for (const field of ["log", "loot", "improvised"] as const) {
      const entries = (record: LiveRecord) => (record as LiveRecord & Record<string, Entry[] | undefined>)[field] ?? [];
      const old = entries(remote);
      const known = new Set(old.map(key));
      const extra = entries(local).filter(entry => !known.has(key(entry)));
      if (extra.length) added = true;
      if (old.length || extra.length) merged[field] = [...old, ...extra];
    }
    return { added, merged };
  }

  async function send(draft: LiveDraft): Promise<{ saved: LiveRecord; wrote: boolean }> {
    const { record, table, create } = draft;
    const base = (table === "combats" ? ROUTES.combats : ROUTES.sessions).replace(":campaignId", campaignId);
    const path = base + "/" + record.id;
    const body = (version: number) => JSON.stringify({ ...record, version });
    try {
      return { saved: await request<LiveRecord>(create ? base : path, { method: create ? "POST" : "PUT", body: body(record.version) }), wrote: true };
    } catch (error) {
      if (!(error instanceof ApiRequestError) || error.code !== "version_conflict") throw error;
      const remote = await request<LiveRecord>(path, { cache: "no-store" });
      const lists = mergeLists(remote, record);
      const remoteWins = remote.updatedAt >= record.updatedAt && !create;
      if (remoteWins && !lists.added) return { saved: remote, wrote: false };
      const winner = remoteWins ? remote : record;
      const snapshot = table === "sessions"
        ? { ...remote, revealed: (winner as LiveRecord & { revealed?: unknown }).revealed }
        : winner;
      const recordToSave = { ...snapshot, ...lists.merged, version: remote.version };
      return {
        saved: await request<LiveRecord>(path, { method: "PUT", body: JSON.stringify(recordToSave) }),
        wrote: !remoteWins,
      };
    }
  }

  async function flush() {
    const failures = new Map<string, unknown>();
    for (;;) {
      const state = await read();
      const entry = Object.entries(state.live ?? {}).find(([key]) => !failures.has(key));
      if (!entry) {
        if (failures.size) throw failures.values().next().value;
        return;
      }
      const [key, draft] = entry;
      let result: Awaited<ReturnType<typeof send>>;
      try {
        result = await send(draft);
      } catch (error) {
        if (!(error instanceof ApiRequestError) || error.status >= 500) throw error;
        failures.set(key, error);
        continue;
      }
      const { saved, wrote } = result;
      await storeCampaign(db, campaignId, current => {
        const cached = current.records[key]?.record;
        if (!cached || cached.version <= saved.version) current.records[key] = { table: draft.table, record: saved as SyncItem["record"] };
        if (wrote) (current.liveAcknowledged ??= {})[key] = saved.version;
        const pending = current.live?.[key];
        if (!pending) return;
        if (pending.revision !== draft.revision || draft.create) {
          // A POST acknowledges the identity only. PUT the complete live state next.
          pending.create = false;
          if (wrote) pending.record.version = saved.version;
        } else {
          delete current.live![key];
        }
      }, true);
    }
  }

  if (!options.indexedDB) {
    try {
      const prefix = `dmsp.live-journal.${campaignId}.`;
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(prefix)) continue;
        const value = localStorage.getItem(key);
        if (!value) continue;
        const { table, record, create }: JournalEntry = JSON.parse(value);
        await queue(table, record, create);
        if (localStorage.getItem(key) === value) localStorage.removeItem(key);
      }
    } catch (error) {
      db.close();
      throw error;
    }
  }

  return { read, queue, remember, flush: () => {
    const key = name + "/live/" + campaignId;
    const existing = flushing.get(key);
    if (existing) return existing;
    const locks = globalThis.navigator?.locks;
    const job = Promise.resolve(locks ? locks.request(key, flush) : flush()).then(() => {}).finally(() => flushing.delete(key));
    flushing.set(key, job);
    return job;
  }, close: () => db.close() };
}
