import { useState } from "react";
import { Link } from "react-router-dom";
import { ROUTES, type BookRecord, type EntityOf } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { BookView } from "../reference/BookView.js";
import { useBookRequest } from "../reference/useBookRequest.js";
import { worldUrl } from "../world/requests.js";

/**
 * Stat block for a combatant: the book creature, or the campaign monster's own stat block when it has one
 * (falling back to the book creature it copies).
 */
export function CombatReference({ refId, campaignId, monster }: {
  refId?: string; campaignId: string; monster?: EntityOf<"monster">;
}) {
  const own = monster && Object.keys(monster.data.statblock ?? {}).length > 0 ? monster : undefined;
  return <section className="combat-reference" aria-label={t("combat.referenceLink")}>
    {monster && <div className="combat-row">
      <Link to={worldUrl(campaignId, monster.id, true)}>{t("combat.openEntry").replace("{name}", monster.name)}</Link>
    </div>}
    {own ? <BookView record={{
      ref: refId ?? "creature/" + own.id + "|homebrew", kind: "creature", name: own.name, source: t("combat.campaignMonster"),
      page: null, srd: false, facets: {}, raw: { name: own.name, ...own.data.statblock },
    }} onRef={() => {}} /> : refId ? <BookReference refId={refId} /> : null}
  </section>;
}

function BookReference({ refId }: { refId: string }) {
  const [trail, setTrail] = useState([refId]);
  const params = new URLSearchParams({ ref: trail.at(-1)! });
  const result = useBookRequest<BookRecord>(ROUTES.book + "/record?" + params);

  return <>
    <div className="combat-row">
      {trail.length > 1 && <button type="button" onClick={() => setTrail(previous => previous.slice(0, -1))}>
        {t("reference.backToRecord")}
      </button>}
      <Link to={"/table/reference?" + params}>{t("combat.openReference")}</Link>
    </div>
    {result?.error ? <p role="alert">{result.error}</p>
      : result?.data ? <BookView key={params.toString()} record={result.data}
        onRef={target => setTrail(previous => [...previous, target])} />
      : <p role="status">{t("combat.referenceLoading")}</p>}
  </>;
}
