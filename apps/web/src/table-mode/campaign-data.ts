import type { CampaignSyncState } from "../sync/types.js";
import { useLiveHub } from "../sync/use-hub.js";
import type { TableDataPreparation } from "./data-preparation.js";

const pending = new Map<string, Promise<void>>();
const changes = new EventTarget();

async function read(campaignId: string, records: string[]): Promise<CampaignSyncState> {
  const { openCampaignSync } = await import("../sync/index.js");
  const sync = await openCampaignSync(campaignId);
  try {
    return await sync.read(records);
  } finally {
    sync.close();
  }
}

export function activeRecord(state: CampaignSyncState | undefined, table: string, id: string) {
  const record = state?.records[table + "/" + id]?.record;
  return record?.deletedAt === null ? record : undefined;
}

export const campaignPreparation: TableDataPreparation = {
  async inspect({ campaignId, sessionId }, signal) {
    if (pending.has(campaignId)) return { state: "preparing" };
    const snapshot = await read(campaignId, ["campaigns/" + campaignId, ...(sessionId ? ["sessions/" + sessionId] : [])]);
    signal.throwIfAborted();
    const ready = activeRecord(snapshot, "campaigns", campaignId) &&
      (!sessionId || activeRecord(snapshot, "sessions", sessionId));
    return { state: ready ? "ready" : "missing" };
  },
  async prepare({ campaignId }) {
    const existing = pending.get(campaignId);
    if (existing) return existing;
    const job = (async () => {
      const [{ openCampaignSync }, { openLiveStore }] = await Promise.all([
        import("../sync/index.js"),
        import("../sync/live.js"),
      ]);
      const sync = await openCampaignSync(campaignId);
      try {
        // Local edits go first: the server creates the NPCs improvised in them, and the download must include those.
        const live = await openLiveStore(campaignId);
        const unsent = await live.flush().then(() => undefined, (error: unknown) => ({ error })).finally(() => live.close());
        await sync.sync();
        const { prepareBookCache } = await import("../features/reference/book-cache.js");
        await prepareBookCache(await sync.read());
        if (unsent) throw unsent.error;
      } finally {
        sync.close();
      }
    })().finally(() => {
      pending.delete(campaignId);
      changes.dispatchEvent(new Event(campaignId));
    });
    pending.set(campaignId, job);
    changes.dispatchEvent(new Event(campaignId));
    return job;
  },
  subscribe({ campaignId }, onChange) {
    changes.addEventListener(campaignId, onChange);
    return () => changes.removeEventListener(campaignId, onChange);
  },
};

/** The campaign's local copy, shared by every reader and up to date with local and downloaded changes. */
export function useSavedCampaign(campaignId: string | null): CampaignSyncState | undefined {
  return useLiveHub(campaignId).snapshot;
}
