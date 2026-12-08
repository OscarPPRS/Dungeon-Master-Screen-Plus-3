import type { StoredCampaign } from "./types";

export function openSyncStore(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("campaigns");
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

export function storeCampaign<T>(
  db: IDBDatabase,
  campaignId: string,
  action: (state: StoredCampaign) => T,
  write: boolean,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("campaigns", write ? "readwrite" : "readonly");
    const store = tx.objectStore("campaigns");
    const request = store.get(campaignId);
    let result: T;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error ?? new Error("Campaign sync transaction aborted."));
    request.onsuccess = () => {
      const state = (request.result as StoredCampaign | undefined) ?? {
        generation: 0, nextOperation: 1, records: {}, pending: [],
      };
      try {
        result = action(state);
        if (write) store.put(state, campaignId);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    };
  });
}
