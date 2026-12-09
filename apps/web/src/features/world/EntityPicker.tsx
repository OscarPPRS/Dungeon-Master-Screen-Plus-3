import { useId, useRef, useState } from "react";
import type { Entity, EntityType } from "@dmsp/shared";
import { api } from "../../core/api.js";
import { Icon, IconButton, entityIcon } from "../../core/ui/index.js";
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
  onSelect?: (entity: Entity) => void;
}

export function EntityPicker({ campaignId, value, onChange, types, label = t("world.entity"), excludeId, onSelect }: EntityPickerProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(0);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const path = entitiesPath(campaignId);
  const params = new URLSearchParams({ q: query.trim() });
  if (types?.length === 1) params.set("type", types[0]!);
  const results = useRequest<Entity[]>(open ? path + "?" + params : null, 0, true, 150);
  const selected = useRequest<Entity>(value ? path + "/" + encodeURIComponent(value) : null);
  const places = useRequest<Entity[]>(open ? path + "?type=location" : null, 0, true);
  const options = results?.data?.filter(entity => entity.id !== excludeId && (!types || types.includes(entity.type))).sort(byName);

  function choose(entity: Entity) {
    onChange(entity.id);
    onSelect?.(entity);
    setOpen(false);
  }

  return <div className="world-picker" onDragOver={event => {
    if (event.dataTransfer.types.includes("application/x-dmsp-world-entry")) event.preventDefault();
  }} onDrop={event => {
    event.preventDefault();
    const id = event.dataTransfer.getData("application/x-dmsp-world-entry");
    if (!id || id === excludeId) return;
    void api<Entity>(path + "/" + encodeURIComponent(id)).then(entity => {
      if (!types || types.includes(entity.type)) choose(entity);
    }).catch(() => undefined);
  }} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <div className="world-picker-input">
      {selected?.data && <Icon name={entityIcon(selected.data.type)} />}
      <label className="world-visually-hidden" htmlFor={id}>{label}</label>
      <input id={id} ref={input} role="combobox" aria-expanded={open} aria-autocomplete="list"
        aria-controls={open ? id + "-options" : undefined}
        aria-activedescendant={open && options?.[active] ? id + "-" + active : undefined}
        placeholder={value ? t(selected?.error ? "world.unavailable" : "world.loading") : t("world.choose")}
        value={open ? query : selected?.data?.name ?? ""}
        onFocus={() => { setOpen(true); setActive(0); setQuery(""); }}
        onClick={() => { if (!open) { setOpen(true); setQuery(""); setActive(0); } }}
        onChange={event => { setOpen(true); setQuery(event.target.value); setActive(0); }}
        onKeyDown={event => {
          if (open && event.key === "Escape") {
            event.preventDefault();
            setOpen(false);
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) { setOpen(true); setQuery(""); setActive(0); return; }
            if (!options?.length) return;
            const next = (active + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
            setActive(next);
            document.getElementById(id + "-" + next)?.scrollIntoView?.({ block: "nearest" });
          } else if (open && event.key === "Enter") {
            event.preventDefault();
            if (options?.[active]) choose(options[active]);
          }
        }} />
      {value && <IconButton icon="close" label={t("world.clear")} onClick={() => { onChange(null); setOpen(false); }} />}
    </div>
    {open && <div className="world-picker-results">
      <RequestStatus result={results} empty={!options?.length} />
      <ul id={id + "-options"} role="listbox" aria-label={label} className="world-links">
        {options?.map((entity, index) => <li id={id + "-" + index} role="option" aria-selected={index === active} key={entity.id}
          className={index === active ? "world-highlight" : undefined}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(entity)}>
          <Icon name={entityIcon(entity.type)} /> {entity.name} <small>{typeLabel(entity.type)} {places?.data?.find(place => place.id === entity.parentId)?.name}</small>
        </li>)}
      </ul>
    </div>}
  </div>;
}

export default EntityPicker;
