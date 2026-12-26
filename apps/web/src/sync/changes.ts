/** Announces committed writes to a campaign's local copy, in this tab and in the others. */
export interface CampaignChange {
  campaignId: string;
  /** Records that changed; undefined when all of them were replaced. Unconfirmed edits may have changed too. */
  records?: string[];
}

const local = new EventTarget();
let channel: BroadcastChannel | undefined;
let opened = false;

function announce(change: CampaignChange) {
  local.dispatchEvent(new CustomEvent("change", { detail: change }));
}

function tabs() {
  if (opened || typeof document === "undefined" || typeof BroadcastChannel === "undefined") return channel;
  opened = true;
  channel = new BroadcastChannel("dmsp-campaign-sync");
  channel.onmessage = ({ data }) => {
    if (data && typeof data.campaignId === "string") announce(data as CampaignChange);
  };
  return channel;
}

export function onCampaignChange(listener: (change: CampaignChange) => void) {
  tabs();
  const handler = (event: Event) => listener((event as CustomEvent<CampaignChange>).detail);
  local.addEventListener("change", handler);
  return () => local.removeEventListener("change", handler);
}

export function notifyChange(campaignId: string, records?: string[]) {
  announce({ campaignId, records });
  try { tabs()?.postMessage({ campaignId, records }); } catch { /* The other tabs read again when they are shown. */ }
}
