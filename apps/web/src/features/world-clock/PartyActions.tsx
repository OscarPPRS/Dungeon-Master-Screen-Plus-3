import { lazy, Suspense, useState } from "react";
import { Button } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";

export type Activity = "travel" | "shortRest" | "longRest";
const PartyActivity = lazy(() => import("./PartyActivity.js"));

export function PartyActions({ campaignId, sessionId, disabled, changed }: {
  campaignId: string; sessionId: string; disabled?: boolean; changed: () => void;
}) {
  const [activity, setActivity] = useState<Activity>();
  return <section className="world-panel world-stack">
    <div className="world-row">
      {(["travel", "shortRest", "longRest"] as const).map(action => <Button key={action} disabled={disabled || activity !== undefined}
        onClick={() => setActivity(action)}>{t(`activity.${action}`)}</Button>)}
    </div>
    {activity && <Suspense fallback={<p role="status">{t("world.loading")}</p>}>
      <PartyActivity key={activity} activity={activity} campaignId={campaignId} sessionId={sessionId}
        disabled={disabled} changed={changed} close={() => setActivity(undefined)} />
    </Suspense>}
  </section>;
}
