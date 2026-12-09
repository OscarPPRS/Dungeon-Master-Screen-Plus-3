import { useState } from "react";
import { ROUTES, type BookRecord } from "@dmsp/shared";
import { api, ApiRequestError } from "../../core/api.js";
import { t } from "../../core/i18n.js";
import { useRequest } from "../world/requests.js";
import { referenceHp, referenceStats } from "./model.js";

type Result = Pick<BookRecord, "ref" | "source" | "name">;

export function CreaturePicker({ select, disabled }: {
  select: (creature: { name: string; ref: string; hp: number | undefined; stats: ReturnType<typeof referenceStats> }) => void;
  disabled: boolean;
}) {
  const [query, setQuery] = useState("");
  const [ref, setRef] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const params = new URLSearchParams({ q: query.trim(), kind: "creature" });
  const search = useRequest<{ items: Result[] }>(query.trim() ? ROUTES.book + "/search?" + params : null, 0, false, 180);
  const items = search?.data?.items ?? [];
  const selected = items.find(row => row.ref === ref);

  async function loadCreature(creature: Result) {
    setLoading(true);
    setError("");
    try {
      const record = await api<BookRecord>(ROUTES.book + "/record?" + new URLSearchParams({ ref: creature.ref }));
      select({ name: record.name, ref: record.ref, hp: referenceHp(record.raw), stats: referenceStats(record.raw) });
    } catch (reason) {
      setError(t(reason instanceof ApiRequestError && reason.code === "book_data_missing"
        ? "reference.missing" : "reference.failed"));
    } finally {
      setLoading(false);
    }
  }

  return <details>
    <summary>{t("combat.reference")}</summary>
    <div className="combat-row">
      <label>{t("combat.search")}
        <input type="search" maxLength={256} value={query} disabled={disabled || loading}
          onChange={event => { setQuery(event.target.value); setRef(""); setError(""); }} />
      </label>
      {items.length > 0 && <>
        <label>{t("combat.selectResult")}
          <select value={selected?.ref ?? ""} disabled={disabled || loading} onChange={event => setRef(event.target.value)}>
            <option value="">{t("combat.selectResult")}</option>
            {items.map(row => <option key={row.ref} value={row.ref}>{row.name} ({row.source})</option>)}
          </select>
        </label>
        <button type="button" disabled={!selected || disabled || loading}
          onClick={() => { if (selected) void loadCreature(selected); }}>{t("combat.loadCreature")}</button>
      </>}
    </div>
    {(loading || (query.trim() && !search)) && <p role="status">{t("combat.referenceLoading")}</p>}
    {search?.data && !items.length && <p role="status">{t("combat.noResults")}</p>}
    {(error || search?.error) && <p role="alert">{error || t("reference.failed")}</p>}
  </details>;
}
