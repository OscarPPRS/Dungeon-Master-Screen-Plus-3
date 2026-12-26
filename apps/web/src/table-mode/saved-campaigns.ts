import type { Campaign } from "@dmsp/shared";
import { useEffect, useState } from "react";
import { onCampaignChange } from "../sync/changes.js";

/** Campaigns saved on this device, while `enabled`. Undefined until they are read. */
export function useSavedCampaigns(enabled: boolean) {
  const [campaigns, setCampaigns] = useState<Campaign[]>();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    async function load() {
      const { openSyncStore, readCampaignRecords } = await import("../sync/store.js");
      const store = await openSyncStore(indexedDB, "dmsp-campaign-sync");
      try {
        const items = await readCampaignRecords(store);
        if (active) setCampaigns(items.map(item => item.record as unknown as Campaign));
      } finally {
        store.close();
      }
    }
    const read = () => { void load().catch(() => { if (active) setCampaigns(previous => previous ?? []); }); };
    const stop = onCampaignChange(({ campaignId, records }) => {
      if (!records || records.includes("campaigns/" + campaignId)) read();
    });
    read();
    return () => { active = false; stop(); };
  }, [enabled]);
  return enabled ? campaigns : undefined;
}
