import { useEffect, useState } from "react";
import type { CampaignSyncState } from "../sync/types.js";
import type { TableDataPreparation } from "./data-preparation.js";

const pending = new Map<string, Promise<void>>();
const changes = new EventTarget();

async function read(campaignId: string): Promise<CampaignSyncState> {
  const { openCampaignSync } = await import("../sync/index.js");
  const sync = await openCampaignSync(campaignId);
  try {
    return await sync.read();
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
    const snapshot = await read(campaignId);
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
        await sync.sync();
        const live = await openLiveStore(campaignId);
        try {
          await live.flush();
          const { prepareBookCache } = await import("../features/reference/book-cache.js");
          await prepareBookCache(await sync.read());
        } finally {
          live.close();
        }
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

export function useSavedCampaign(campaignId: string | null) {
  const [snapshot, setSnapshot] = useState<{ campaignId: string; data?: CampaignSyncState }>();
  useEffect(() => {
    if (!campaignId) return;
    let active = true;
    function refresh(id: string) {
      void read(id).then(data => {
        if (active) setSnapshot({ campaignId: id, data });
      }, () => {
        if (active) setSnapshot({ campaignId: id });
      });
    }
    const stop = campaignPreparation.subscribe({ campaignId }, () => refresh(campaignId));
    refresh(campaignId);
    return () => {
      active = false;
      stop();
    };
  }, [campaignId]);
  return snapshot?.campaignId === campaignId ? snapshot?.data : undefined;
}
