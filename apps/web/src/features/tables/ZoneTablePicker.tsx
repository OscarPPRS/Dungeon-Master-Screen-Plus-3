import { useId } from "react";
import { t } from "../../core/i18n.js";
import { splitLines } from "../world/entityForm.js";
import { sortedByName } from "../world/requests.js";
import { useAvailableTables } from "./requests.js";

export function ZoneTableNames({ campaignId, ids }: { campaignId: string; ids: string[] }) {
  const { items, loading, error } = useAvailableTables(campaignId);
  if (loading) return <>{t("world.loading")}</>;
  if (error) return <>{error}</>;
  return <>{ids.map(id => items.find(table => table.id === id)?.name ?? t("world.unavailable")).join(", ")}</>;
}

export function ZoneTablePicker({ campaignId, value, onChange }: {
  campaignId: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const { items, loading, error } = useAvailableTables(campaignId);
  const labelId = useId();
  const ids = splitLines(value);
  const change = (next: string[]) => onChange(next.join("\n"));

  return <div className="world-field">
    <label htmlFor={labelId}>{t("tables.addToZone")}</label>
    <select id={labelId} value="" disabled={loading} onChange={event => {
      if (event.target.value) change([...ids, event.target.value]);
    }}>
      <option value="">{t(loading ? "world.loading" : "world.choose")}</option>
      {sortedByName(items).filter(table => !ids.includes(table.id)).map(table => <option key={table.id} value={table.id}>
        {table.name}{table.campaignId === null ? " (" + t("tables.global").toLowerCase() + ")" : ""}
      </option>)}
    </select>
    {error && <span role="alert">{error}</span>}
    {ids.map((id, index) => <div className="world-row" key={id + ":" + index}>
      <span>{items.find(table => table.id === id)?.name ?? id}</span>
      <button type="button" disabled={index === 0} onClick={() => {
        const next = [...ids];
        next.splice(index, 1);
        next.splice(index - 1, 0, id);
        change(next);
      }}>{t("world.moveUp")}</button>
      <button type="button" onClick={() => change(ids.filter((_, i) => i !== index))}>{t("world.remove")}</button>
    </div>)}
  </div>;
}
