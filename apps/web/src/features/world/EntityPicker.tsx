import { useState } from "react";
import type { Entity, EntityType } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { RequestStatus, typeLabel } from "./controls.js";
import { byName, entitiesPath, useRequest } from "./requests.js";

import "./world.css";

export interface EntityPickerProps {
  campaignId: string;
  value: string | null;
  onChange: (id: string | null) => void;
  types?: readonly EntityType[];
  label?: string;
  excludeId?: string;
}

export function EntityPicker({ campaignId, value, onChange, types, label = t("world.entity"), excludeId }: EntityPickerProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const path = entitiesPath(campaignId);
  const params = new URLSearchParams({ q: query.trim() });
  if (types?.length === 1) params.set("type", types[0]!);
  const results = useRequest<Entity[]>(open ? path + "?" + params : null, 0, true, 150);
  const selected = useRequest<Entity>(value ? path + "/" + encodeURIComponent(value) : null);
  const options = results?.data?.filter(entity => entity.id !== excludeId && (!types || types.includes(entity.type))).sort(byName);

  return <div className="world-picker">
    <div className="world-row">
      <button type="button" aria-label={label} aria-expanded={open} onClick={() => { setOpen(!open); setQuery(""); }}>
        {selected?.data?.name ?? (value ? t(selected?.error ? "world.unavailable" : "world.loading") : t("world.choose"))}
      </button>
      {value && <button type="button" onClick={() => { onChange(null); setOpen(false); }}>{t("world.clear")}</button>}
    </div>
    {open && <div className="world-picker-results">
      <input autoFocus type="search" aria-label={t("world.search")} value={query} onChange={event => setQuery(event.target.value)} />
      <RequestStatus result={results} empty={!options?.length} />
      <ul className="world-links">{options?.map(entity => <li key={entity.id}>
        <button type="button" onClick={() => { onChange(entity.id); setOpen(false); }}>
          {entity.name} <small>{typeLabel(entity.type)}</small>
        </button>
      </li>)}</ul>
    </div>}
  </div>;
}

export default EntityPicker;
