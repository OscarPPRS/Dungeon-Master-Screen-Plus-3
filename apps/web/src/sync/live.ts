import { ROUTES } from "@dmsp/shared";
import { api, ApiRequestError } from "../core/api.js";
import type { SyncOptions } from "./index.js";
import { openSyncStore, storeCampaign } from "./store.js";
import type { LiveDraft, LiveRecord, LiveTable, SyncItem } from "./types.js";

const flushing = new Map<string, Promise<void>>();

const LIST_FIELDS = ["log", "loot", "improvised"] as const;
type ListField = typeof LIST_FIELDS[number];
type ListEntry = { id?: string; at: string; text?: string };
const LIST_FIELD_SET = new Set<string>(LIST_FIELDS);
const SYNC_FIELD_SET = new Set(["id", "campaignId", "createdAt", "updatedAt", "version", "deletedAt"]);

export interface LiveIssue {
  kind: "session_closed" | "not_found";
  message: string;
}

export interface LiveDraftState extends LiveDraft {
  /** Cached server snapshot before local edits began, used as common ancestor for 3-way conflict merges. */
  base?: LiveRecord;
  /** Keys of list entries (`log`, `loot`, `improvised`) removed locally so conflicts never resurrect them. */
  removedListIds?: Partial<Record<ListField, string[]>>;
  /** Terminal server error that stops automatic retries until the user reviews and discards the draft. */
  issue?: LiveIssue;
}

interface JournalEntry {
  table: LiveTable;
  record: LiveRecord;
  create: boolean;
}

function journalKey(campaignId: string, table: LiveTable, id: string) {
  return `dmsp.live-journal.${campaignId}.${table}.${id}`;
}

export function clearLiveJournal(campaignId: string, table: LiveTable, id: string) {
  try {
    localStorage.removeItem(journalKey(campaignId, table, id));
  } catch {
    // Ignore when synchronous storage is unavailable.
  }
}

/** Undefined for a missing or unreadable entry, so a damaged one never blocks the rest or later edits. */
function parseJournal(value: string | null): JournalEntry | undefined {
  try {
    const entry = JSON.parse(value ?? "null") as JournalEntry | null;
    return entry?.record?.id && entry.table ? entry : undefined;
  } catch {
    return undefined;
  }
}

/** Keep the last edit across a page exit while the IndexedDB transaction is committing. */
export function journalLiveEdit(table: LiveTable, record: LiveRecord, create: boolean) {
  const key = journalKey(record.campaignId, table, record.id);
  try {
    const previous = parseJournal(localStorage.getItem(key));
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    return keysA.length === keysB.length && keysA.every(k => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
  }
  return false;
}

function entryKey(entry: ListEntry): string {
  return entry.id ?? JSON.stringify([entry.at, entry.text]);
}

function listOf(record: LiveRecord | undefined, field: ListField): ListEntry[] {
  if (!record) return [];
  const value = (record as LiveRecord & Partial<Record<ListField, ListEntry[]>>)[field];
  return Array.isArray(value) ? value : [];
}

function trackRemovedListIds(
  previousRemoved: Partial<Record<ListField, string[]>> | undefined,
  earlierRecord: LiveRecord | undefined,
  nextRecord: LiveRecord,
): Partial<Record<ListField, string[]>> | undefined {
  let result: Partial<Record<ListField, string[]>> | undefined;
  for (const field of LIST_FIELDS) {
    const removed = new Set(previousRemoved?.[field] ?? []);
    const nextKeys = new Set(listOf(nextRecord, field).map(entryKey));
    for (const entry of listOf(earlierRecord, field)) {
      const id = entryKey(entry);
      if (!nextKeys.has(id)) removed.add(id);
    }
    for (const id of nextKeys) removed.delete(id);
    if (removed.size) {
      result ??= {};
      result[field] = [...removed];
    }
  }
  return result;
}

/** 3-way merge of list fields (`log`, `loot`, `improvised`) preserving concurrent additions without resurrecting deletions. */
function mergeLists(
  remote: LiveRecord,
  local: LiveRecord,
  base: LiveRecord | undefined,
  removedListIds: Partial<Record<ListField, string[]>> | undefined,
) {
  let changed = false;
  const merged: Record<string, ListEntry[]> = {};
  for (const field of LIST_FIELDS) {
    const remoteEntries = listOf(remote, field);
    const localEntries = listOf(local, field);
    const baseKeys = new Set(listOf(base, field).map(entryKey));
    const localKeys = new Set(localEntries.map(entryKey));
    const localRemoved = new Set(removedListIds?.[field] ?? []);
    for (const id of baseKeys) {
      if (!localKeys.has(id)) localRemoved.add(id);
    }
    const keptRemote = remoteEntries.filter(entry => !localRemoved.has(entryKey(entry)));
    const remoteKeys = new Set(remoteEntries.map(entryKey));
    const extraLocal = localEntries.filter(entry => {
      const id = entryKey(entry);
      return !remoteKeys.has(id) && !baseKeys.has(id);
    });
    const fieldChanged = keptRemote.length !== remoteEntries.length || extraLocal.length > 0;
    if (fieldChanged) changed = true;
    if (remoteEntries.length || localEntries.length || fieldChanged) {
      merged[field] = [...keptRemote, ...extraLocal];
    }
  }
  return { changed, merged };
}

function mergeSessionSnapshot(
  remote: LiveRecord,
  local: LiveRecord,
  base: LiveRecord | undefined,
  remoteWins: boolean,
  create: boolean,
): { snapshot: LiveRecord; changed: boolean } {
  if (create) {
    return { snapshot: local, changed: true };
  }
  if (!base) {
    const winner = remoteWins ? remote : local;
    const remoteRec = remote as Record<string, unknown>;
    const winnerRec = winner as Record<string, unknown>;
    const snapshot = { ...remote, revealed: winnerRec.revealed } as LiveRecord;
    return { snapshot, changed: !deepEqual(remoteRec.revealed, winnerRec.revealed) };
  }
  const remoteRec = remote as Record<string, unknown>;
  const localRec = local as Record<string, unknown>;
  const baseRec = base as Record<string, unknown>;
  const snapshot: Record<string, unknown> = { ...remoteRec };
  let changed = false;
  const fields = new Set([...Object.keys(remoteRec), ...Object.keys(localRec)]);
  for (const field of fields) {
    if (SYNC_FIELD_SET.has(field) || LIST_FIELD_SET.has(field)) continue;
    const rVal = remoteRec[field];
    const lVal = localRec[field];
    const bVal = baseRec[field];
    if (field === "prep" && isPlainObject(rVal) && isPlainObject(lVal) && isPlainObject(bVal)) {
      const mergedPrep: Record<string, unknown> = { ...rVal };
      const prepKeys = new Set([...Object.keys(rVal), ...Object.keys(lVal)]);
      for (const step of prepKeys) {
        const lChanged = !deepEqual(lVal[step], bVal[step]);
        const rChanged = !deepEqual(rVal[step], bVal[step]);
        if (lChanged && (!rChanged || !remoteWins)) {
          mergedPrep[step] = lVal[step];
          if (!deepEqual(lVal[step], rVal[step])) changed = true;
        }
      }
      snapshot[field] = mergedPrep;
      continue;
    }
    const lChanged = !deepEqual(lVal, bVal);
    const rChanged = !deepEqual(rVal, bVal);
    if (lChanged && (!rChanged || !remoteWins)) {
      if (lVal === undefined) delete snapshot[field];
      else snapshot[field] = lVal;
      if (!deepEqual(lVal, rVal)) changed = true;
    }
  }
  return { snapshot: snapshot as LiveRecord, changed };
}

function carryRemoteLists(
  saved: LiveRecord,
  sentDraft: LiveRecord,
  pendingRecord: LiveRecord,
  pendingRemoved: Partial<Record<ListField, string[]>> | undefined,
): Record<string, ListEntry[]> | undefined {
  let patch: Record<string, ListEntry[]> | undefined;
  for (const field of LIST_FIELDS) {
    if (!Object.hasOwn(saved, field)) continue;
    const savedEntries = listOf(saved, field);
    const draftKeys = new Set(listOf(sentDraft, field).map(entryKey));
    const savedKeys = new Set(savedEntries.map(entryKey));
    const pendingEntries = listOf(pendingRecord, field);
    const removedKeys = new Set(pendingRemoved?.[field] ?? []);
    const survivingPending = pendingEntries.filter(entry => {
      const id = entryKey(entry);
      return !(draftKeys.has(id) && !savedKeys.has(id));
    });
    const survivingKeys = new Set(survivingPending.map(entryKey));
    const remoteAdded = savedEntries.filter(entry => {
      const id = entryKey(entry);
      return !draftKeys.has(id) && !survivingKeys.has(id) && !removedKeys.has(id);
    });
    if (remoteAdded.length || survivingPending.length !== pendingEntries.length) {
      patch ??= {};
      patch[field] = [...remoteAdded, ...survivingPending];
    }
  }
  return patch;
}

function terminalIssue(error: unknown): LiveIssue | undefined {
  if (!(error instanceof ApiRequestError)) return undefined;
  if (error.status === 409 && error.code === "session_closed") {
    return { kind: "session_closed", message: error.message };
  }
  if (error.status === 404) {
    return { kind: "not_found", message: error.message };
  }
  return undefined;
}

export async function openLiveStore(campaignId: string, options: SyncOptions = {}) {
  const name = options.databaseName ?? "dmsp-campaign-sync";
  const db = await openSyncStore(options.indexedDB ?? indexedDB, name);
  const request = options.request ?? api;
  /** Every unconfirmed edit plus the whole server copy, or only the records named by `records` (`table/id`). */
  const read = (records?: readonly string[]) => storeCampaign(db, campaignId, state => state, false, { records });

  async function queue<T extends LiveRecord>(table: LiveTable, record: T, create = false) {
    if (record.campaignId !== campaignId) throw new Error("Campaign mismatch.");
    const key = table + "/" + record.id;
    await storeCampaign(db, campaignId, state => {
      const previous = state.live?.[key] as LiveDraftState | undefined;
      if (previous && previous.record.updatedAt > record.updatedAt) return;
      const cached = state.records[key]?.record as LiveRecord | undefined;
      const acknowledged = state.liveAcknowledged?.[key];
      const version = previous?.record.version ??
        (cached && acknowledged === cached.version && cached.version === record.version + 1 ? cached.version : record.version);
      const isCreate = previous?.create ?? create;
      const base = previous ? previous.base : (isCreate ? undefined : cached);
      const removedListIds = trackRemovedListIds(previous?.removedListIds, previous?.record ?? base, record);
      const draft: LiveDraftState = {
        table,
        record: { ...record, version },
        create: isCreate,
        revision: state.nextOperation++,
        ...(base ? { base } : {}),
        ...(removedListIds ? { removedListIds } : {}),
        ...(previous?.issue ? { issue: previous.issue } : {}),
      };
      (state.live ??= {})[key] = draft;
    }, true, { records: [key], live: [key] });
  }

  async function remember(table: LiveTable, records: readonly LiveRecord[]) {
    const own = records.filter(record => record.campaignId === campaignId);
    await storeCampaign(db, campaignId, state => {
      for (const record of own) {
        const key = table + "/" + record.id;
        const previous = state.records[key]?.record;
        if (!previous || (previous.version <= record.version && !deepEqual(previous, record))) {
          state.records[key] = { table, record: record as SyncItem["record"] };
        }
      }
    }, true, { records: own.map(record => table + "/" + record.id), live: [] });
  }

  async function discard(table: LiveTable, id: string) {
    const key = table + "/" + id;
    if (!options.indexedDB) clearLiveJournal(campaignId, table, id);
    await storeCampaign(db, campaignId, current => {
      if (current.live) delete current.live[key];
    }, true, { records: [], live: [key] });
  }

  async function send(draft: LiveDraftState): Promise<{ saved: LiveRecord; wrote: boolean }> {
    const { record, table, create } = draft;
    const base = (table === "combats" ? ROUTES.combats : ROUTES.sessions).replace(":campaignId", campaignId);
    const path = base + "/" + record.id;
    const body = (version: number) => JSON.stringify({ ...record, version });
    try {
      return { saved: await request<LiveRecord>(create ? base : path, { method: create ? "POST" : "PUT", body: body(record.version) }), wrote: true };
    } catch (error) {
      if (!(error instanceof ApiRequestError) || error.code !== "version_conflict") throw error;
      const remote = await request<LiveRecord>(path, { cache: "no-store" });
      const lists = mergeLists(remote, record, draft.base, draft.removedListIds);
      const remoteWins = remote.updatedAt >= record.updatedAt && !create;
      if (table === "sessions") {
        const merged = mergeSessionSnapshot(remote, record, draft.base, remoteWins, create);
        if (!merged.changed && !lists.changed) return { saved: remote, wrote: false };
        const recordToSave = { ...merged.snapshot, ...lists.merged, version: remote.version };
        return {
          saved: await request<LiveRecord>(path, { method: "PUT", body: JSON.stringify(recordToSave) }),
          wrote: true,
        };
      }
      if (remoteWins && !lists.changed) return { saved: remote, wrote: false };
      const snapshot = remoteWins ? remote : record;
      const recordToSave = { ...snapshot, ...lists.merged, version: remote.version };
      return {
        saved: await request<LiveRecord>(path, { method: "PUT", body: JSON.stringify(recordToSave) }),
        wrote: true,
      };
    }
  }

  async function flush() {
    const failures = new Map<string, unknown>();
    for (;;) {
      const state = await read([]);
      const entry = Object.entries(state.live ?? {}).find(
        ([key, item]) => !failures.has(key) && !(item as LiveDraftState).issue,
      );
      if (!entry) {
        if (failures.size) throw failures.values().next().value;
        return;
      }
      const [key, rawDraft] = entry;
      const draft = rawDraft as LiveDraftState;
      let result: Awaited<ReturnType<typeof send>>;
      try {
        result = await send(draft);
      } catch (error) {
        const issue = terminalIssue(error);
        if (issue) {
          await storeCampaign(db, campaignId, current => {
            const pending = current.live?.[key] as LiveDraftState | undefined;
            if (pending) pending.issue = issue;
          }, true, { records: [], live: [key] });
          continue;
        }
        if (!(error instanceof ApiRequestError) || error.status >= 500) throw error;
        failures.set(key, error);
        continue;
      }
      const { saved, wrote } = result;
      await storeCampaign(db, campaignId, current => {
        const cached = current.records[key]?.record;
        if (!cached || cached.version <= saved.version) {
          current.records[key] = { table: draft.table, record: saved as SyncItem["record"] };
        }
        if (wrote || saved.version > draft.record.version) {
          (current.liveAcknowledged ??= {})[key] = Math.max(current.liveAcknowledged?.[key] ?? -1, saved.version);
        }
        const pending = current.live?.[key] as LiveDraftState | undefined;
        if (!pending) return;
        if (pending.revision !== draft.revision || draft.create) {
          // A POST acknowledges the identity only. PUT the complete live state next.
          pending.create = false;
          if (wrote || saved.version > pending.record.version) {
            pending.record.version = saved.version;
          }
          if (!draft.create) {
            const carried = carryRemoteLists(saved, draft.record, pending.record, pending.removedListIds);
            if (carried) pending.record = { ...pending.record, ...carried };
            pending.base = saved;
            const remainingRemoved = trackRemovedListIds(undefined, saved, pending.record);
            if (remainingRemoved) pending.removedListIds = remainingRemoved;
            else delete pending.removedListIds;
          }
        } else {
          delete current.live![key];
        }
      }, true, { records: [key], live: [key] });
    }
  }

  if (!options.indexedDB) {
    try {
      const prefix = `dmsp.live-journal.${campaignId}.`;
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(prefix)) continue;
        const value = localStorage.getItem(key);
        if (!value) continue;
        const entry = parseJournal(value);
        if (entry) await queue(entry.table, entry.record, entry.create);
        // Unreadable text cannot be sent, but it is kept aside in case it can be recovered by hand.
        else localStorage.setItem("dmsp.live-journal-damaged." + key.slice(prefix.length), value);
        if (localStorage.getItem(key) === value) localStorage.removeItem(key);
      }
    } catch (error) {
      db.close();
      throw error;
    }
  }

  return { read, queue, remember, discard, flush: () => {
    const key = name + "/live/" + campaignId;
    const existing = flushing.get(key);
    if (existing) return existing;
    const locks = globalThis.navigator?.locks;
    const job = Promise.resolve(locks ? locks.request(key, flush) : flush()).then(() => {}).finally(() => flushing.delete(key));
    flushing.set(key, job);
    return job;
  }, close: () => db.close() };
}
