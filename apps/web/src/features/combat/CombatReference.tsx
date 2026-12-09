import { useState } from "react";
import { Link } from "react-router-dom";
import { ROUTES, type BookRecord } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { BookView } from "../reference/BookView.js";
import { useBookRequest } from "../reference/useBookRequest.js";

export function CombatReference({ refId }: { refId: string }) {
  const [trail, setTrail] = useState([refId]);
  const params = new URLSearchParams({ ref: trail.at(-1)! });
  const result = useBookRequest<BookRecord>(ROUTES.book + "/record?" + params);

  return <section className="combat-reference" aria-label={t("combat.referenceLink")}>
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
  </section>;
}
