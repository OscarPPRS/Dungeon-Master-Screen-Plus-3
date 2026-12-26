import { lazy, Suspense, useState, type ReactNode } from "react";
import { Button } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";

export type Activity = "travel" | "shortRest" | "longRest";
const PartyActivity = lazy(() => import("./PartyActivity.js"));

/** Travel and rests, with room in the same row for the page's own actions (`children`). */
export function PartyActions({ campaignId, sessionId, disabled, changed, children }: {
  children?: ReactNode; campaignId: string; sessionId: string; disabled?: boolean; changed: () => void;
}) {
  const [activity, setActivity] = useState<Activity>();
  return <section className="world-stack">
    <div className="world-row">
      {children}
      {(["travel", "shortRest", "longRest"] as const).map(action => <Button key={action} disabled={disabled || activity !== undefined}
        onClick={() => setActivity(action)}>{t(`activity.${action}`)}</Button>)}
    </div>
    {activity && <div className="world-panel world-stack"><Suspense fallback={<p role="status">{t("world.loading")}</p>}>
      <PartyActivity key={activity} activity={activity} campaignId={campaignId} sessionId={sessionId}
        disabled={disabled} changed={changed} close={() => setActivity(undefined)} />
    </Suspense></div>}
  </section>;
}
