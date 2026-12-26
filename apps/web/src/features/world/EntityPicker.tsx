import { useId, useState } from "react";
import type { Entity, EntityIndexEntry, EntityType } from "@dmsp/shared";
import { api } from "../../core/api.js";
import { Icon, IconButton, entityIcon } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";
import { RequestStatus } from "./controls.js";
import { entityMeta } from "./EntityRow.js";
import { byName, entitiesPath, entityIndexPath, useRequest } from "./requests.js";

import "./world.css";

type Choice = Pick<Entity, "id" | "name" | "type">;

export interface EntityPickerProps {
  campaignId: string;
  value: string | null;
  onChange: (id: string | null) => void;
  types?: readonly EntityType[];
  label?: string;
  excludeId?: string;
  onSelect?: (entity: Choice) => void;
  autoFocus?: boolean;
}

export function EntityPicker({ campaignId, value, onChange, types, label = t("world.entity"), excludeId, onSelect, autoFocus }: EntityPickerProps) {
  const id = useId();
  const [active, setActive] = useState(0);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const path = entitiesPath(campaignId);
  const results = useRequest<EntityIndexEntry[]>(open
    ? entityIndexPath(campaignId, { q: query.trim(), ...(types?.length && { types: types.join() }) }) : null, 0, true, 150);
  const selected = useRequest<Entity>(value ? path + "/" + encodeURIComponent(value) : null);
  const options = results?.data?.filter(entity => entity.id !== excludeId).sort(byName);

  function choose(entity: Choice) {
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
    <div className="world-picker-input" data-value={value ? "" : undefined}>
      <Icon name={selected?.data ? entityIcon(selected.data.type) : "search"} style={selected?.data && { color: `var(--entity-${selected.data.type})` }} />
      <label className="sr-only" htmlFor={id}>{label}</label>
      <input id={id} autoFocus={autoFocus} role="combobox" aria-expanded={open} aria-autocomplete="list"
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
          <Icon name={entityIcon(entity.type)} style={{ color: `var(--entity-${entity.type})` }} /><span>{entity.name}</span> <small>{entityMeta(entity.type, entity.parentName)}</small>
        </li>)}
      </ul>
    </div>}
  </div>;
}

export default EntityPicker;
