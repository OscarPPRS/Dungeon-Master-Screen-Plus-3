import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { liveHub, openHub, type LiveHub, type LiveHubState } from "./live-hub.js";
import type { SyncItem } from "./types.js";

const none: LiveHubState = { status: "idle", pending: 0, unsaved: {} };

/** The hub of a campaign, held while the component is mounted. */
function useHub(campaignId: string | null): LiveHub | undefined {
  const [held, setHeld] = useState<LiveHub>();
  useEffect(() => {
    if (!campaignId) return;
    const hub = liveHub(campaignId);
    const release = hub.acquire();
    setHeld(hub);
    return release;
  }, [campaignId]);
  // Another reader's hub serves the first render, so a page change does not flash empty.
  return campaignId ? held?.campaignId === campaignId ? held : openHub(campaignId) : undefined;
}

function useHubValue<T>(hub: LiveHub | undefined, select: () => T) {
  const subscribe = useCallback((listener: () => void) => hub?.subscribe(listener) ?? (() => {}), [hub]);
  return useSyncExternalStore(subscribe, select);
}

/** Shared view of a campaign's local copy. Renders again whenever any of it changes. */
export function useLiveHub(campaignId: string | null): LiveHubState & { hub?: LiveHub } {
  const hub = useHub(campaignId);
  return { ...useHubValue(hub, () => hub?.state ?? none), hub };
}

/** One saved record that is not deleted. Renders again only when that record changes. */
export function useSavedRecord(campaignId: string | null, table: SyncItem["table"], id: string | null) {
  const hub = useHub(campaignId);
  return useHubValue(hub, () => {
    const record = id ? hub?.state.snapshot?.records[table + "/" + id]?.record : undefined;
    return record?.deletedAt === null ? record : undefined;
  });
}
