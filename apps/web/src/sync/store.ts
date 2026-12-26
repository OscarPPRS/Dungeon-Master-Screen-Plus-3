import { notifyChange } from "./changes.js";
import type { LiveDraft, StoredCampaign, SyncItem } from "./types.js";

/**
 * IndexedDB layout, version 2. Version 1 kept a campaign in one object, so every hit point rewrote it whole.
 * - `campaigns`: cursor, counters and queued session operations, by campaign id.
 * - `records`: the server copy, one row per record, by [campaign id, `table/id`].
 * - `live`: edits the server has not confirmed, one row per record, by [campaign id, `table/id`].
 */
const VERSION = 2;
type Meta = Omit<StoredCampaign, "records" | "live">;
type Key = [campaignId: string, key: string];

/** Runs inside the upgrade transaction: if anything fails, the version 1 database stays exactly as it was. */
function upgrade(db: IDBDatabase, tx: IDBTransaction, oldVersion: number) {
  if (oldVersion < 1) db.createObjectStore("campaigns");
  if (oldVersion < 2) {
    const records = db.createObjectStore("records");
    const live = db.createObjectStore("live");
    const request = tx.objectStore("campaigns").openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const { records: savedRecords, live: savedLive, ...meta } = cursor.value as StoredCampaign;
      const campaignId = String(cursor.key);
      for (const [key, item] of Object.entries(savedRecords ?? {})) records.put(item, [campaignId, key]);
      for (const [key, draft] of Object.entries(savedLive ?? {})) live.put(draft, [campaignId, key]);
      cursor.update(meta);
      cursor.continue();
    };
  }
}

/** A connection that reopens itself: browsers close idle ones, and Table keeps its own for hours. */
export interface SyncDatabase {
  use(): Promise<IDBDatabase>;
  close(): void;
}

export async function openSyncStore(factory: IDBFactory, name: string): Promise<SyncDatabase> {
  let current: Promise<IDBDatabase> | undefined;
  let closed = false;
  const connect = () => new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(name, VERSION);
    request.onupgradeneeded = event => upgrade(request.result, request.transaction!, event.oldVersion);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); current = undefined; };
      db.onclose = () => { current = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
  const store: SyncDatabase = {
    use() {
      if (closed) return Promise.reject(new Error("Campaign store is closed."));
      current ??= connect().catch(error => { current = undefined; throw error; });
      return current;
    },
    close() {
      closed = true;
      void current?.then(db => db.close(), () => {});
    },
  };
  await store.use();
  return store;
}

async function transaction(database: SyncDatabase, stores: string[], mode: IDBTransactionMode) {
  try {
    return (await database.use()).transaction(stores, mode);
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== "InvalidStateError") throw error;
    // The connection was closing; its close event has cleared it or is about to.
    await new Promise(resolve => setTimeout(resolve));
    return (await database.use()).transaction(stores, mode);
  }
}

const result = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const campaignRange = (campaignId: string) => IDBKeyRange.bound([campaignId], [campaignId, []]);

async function load<T>(store: IDBObjectStore, campaignId: string, keys?: readonly string[]) {
  const [found, values] = keys
    ? [keys, await Promise.all(keys.map(key => result<T | undefined>(store.get([campaignId, key]))))]
    : await Promise.all([
      result(store.getAllKeys(campaignRange(campaignId))).then(rows => rows.map(row => (row as Key)[1])),
      result<T[]>(store.getAll(campaignRange(campaignId))),
    ]);
  const rows: Record<string, T> = {};
  found.forEach((key, index) => {
    const value = values[index];
    if (value !== undefined) rows[key] = value;
  });
  return rows;
}

/** Record keys an action needs. Left out, all of them are loaded. */
export interface StoreScope {
  records?: readonly string[];
  live?: readonly string[];
}

/**
 * Runs `action` on a campaign's stored state in one transaction and saves what it changed. With a `scope`, only
 * those rows are present in the state. Records must be replaced, not edited in place; assigning a new `records`
 * object replaces every record of the campaign.
 */
export async function storeCampaign<T>(
  database: SyncDatabase,
  campaignId: string,
  action: (state: StoredCampaign) => T,
  write: boolean,
  scope: StoreScope = {},
): Promise<T> {
  const tx = await transaction(database, ["campaigns", "records", "live"], write ? "readwrite" : "readonly");
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Campaign sync transaction aborted."));
  });
  done.catch(() => {});
  const campaigns = tx.objectStore("campaigns");
  const recordRows = tx.objectStore("records");
  const liveRows = tx.objectStore("live");
  let value: T;
  let changed: string[] | undefined = [];
  let notify = false;
  try {
    const [stored, records, live] = await Promise.all([
      result<Meta | undefined>(campaigns.get(campaignId)),
      load<SyncItem>(recordRows, campaignId, scope.records),
      load<LiveDraft>(liveRows, campaignId, scope.live),
    ]);
    const before = JSON.stringify(stored);
    const loadedLive = Object.keys(live);
    const state: StoredCampaign = { ...(stored ?? { generation: 0, nextOperation: 1, pending: [] }), records: { ...records }, live };
    const initial = state.records;
    value = action(state);
    if (write) {
      const { records: nextRecords, live: nextLive = {}, ...meta } = state;
      const replaced = nextRecords !== initial;
      if (replaced) recordRows.delete(campaignRange(campaignId));
      for (const [key, item] of Object.entries(nextRecords)) {
        if (!replaced && records[key] === item) continue;
        recordRows.put(item, [campaignId, key]);
        changed.push(key);
      }
      if (!replaced) for (const key of Object.keys(records)) {
        if (key in nextRecords) continue;
        recordRows.delete([campaignId, key]);
        changed.push(key);
      }
      for (const key of loadedLive) if (!(key in nextLive)) liveRows.delete([campaignId, key]);
      for (const [key, draft] of Object.entries(nextLive)) liveRows.put(draft, [campaignId, key]);
      const metaChanged = JSON.stringify(meta) !== before;
      if (metaChanged) campaigns.put(meta, campaignId);
      notify = replaced || metaChanged || changed.length > 0 || loadedLive.length > 0 || Object.keys(nextLive).length > 0;
      if (replaced) changed = undefined;
    }
  } catch (error) {
    try { tx.abort(); } catch { /* It had already ended. */ }
    throw error;
  }
  await done;
  if (notify) notifyChange(campaignId, changed);
  return value;
}

/** Campaigns saved on this device, by id. */
export async function readCampaignRecords(database: SyncDatabase): Promise<SyncItem[]> {
  const tx = await transaction(database, ["campaigns", "records"], "readonly");
  const ids = await result(tx.objectStore("campaigns").getAllKeys());
  const items = await Promise.all(ids.map(id =>
    result<SyncItem | undefined>(tx.objectStore("records").get([id as string, "campaigns/" + String(id)]))));
  return items.filter(item => item?.record.deletedAt === null) as SyncItem[];
}
