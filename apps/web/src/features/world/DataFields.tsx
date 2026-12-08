import { useId, type ReactNode } from "react";
import { BUILTIN_BIOMES } from "@dmsp/shared";
import { ZoneTableNames, ZoneTablePicker } from "../tables/ZoneTablePicker.js";
import type { Entity, NameCulture } from "@dmsp/shared";
import { Link } from "react-router-dom";
import { t } from "../../core/i18n.js";
import { EntityPicker } from "./EntityPicker.js";
import { Field, fieldLabel, optionLabel } from "./controls.js";
import { toForm, type Fields, type FormData } from "./entityForm.js";

import { entitiesPath, useRequest, worldUrl } from "./requests.js";

export function CultureSelect({ cultures, value, onChange, emptyLabel = t("world.none") }: {
  cultures: NameCulture[]; value: string | null; onChange: (id: string | null) => void; emptyLabel?: string;
}) {
  return <Field name="nameCultureId"><select value={value ?? ""} onChange={event => onChange(event.target.value || null)}>
    <option value="">{emptyLabel}</option>
    {value && !cultures.some(culture => culture.id === value) && <option value={value}>{t("world.unavailable")}</option>}
    {cultures.map(culture => <option key={culture.id} value={culture.id}>{culture.name}</option>)}
  </select></Field>;
}

interface DataFieldsProps {
  campaignId: string;
  cultures: NameCulture[];
  fields: Fields;
  form: FormData;
  onChange: (form: FormData) => void;
  effective?: FormData;
}

export function DataFields({ campaignId, cultures, fields, form, onChange, effective }: DataFieldsProps) {
  const biomeOptions = useId();
  return <div className="world-fields">{Object.entries(fields).map(([name, spec]) => {
    const value = form[name];
    const set = (next: unknown) => onChange({ ...form, [name]: next });
    const nested = (fields: Fields, form: FormData, onChange: (form: FormData) => void) =>
      <DataFields {...{ campaignId, cultures, fields, form, onChange, effective }} />;
    let control: ReactNode;
    switch (spec.kind) {
      case "group":
        control = <fieldset className="world-full"><legend>{fieldLabel(name)}</legend>{nested(spec.fields, value as FormData, set)}</fieldset>;
        break;
      case "overrides": {
        const overrides = value as FormData;
        control = <fieldset className="world-full"><legend>{fieldLabel(name)}</legend>
          {Object.entries(spec.fields).map(([key, field]) => {
            const enabled = Object.hasOwn(overrides, key);
            const effectiveValue = effective?.[key];
            const shown = field.kind === "enum" && typeof effectiveValue === "string" ? optionLabel(effectiveValue) : effectiveValue;
            return <div key={key} className="world-override">
              <label className="world-check">
                <input type="checkbox" checked={enabled} onChange={() => {
                  const next = { ...overrides };
                  if (enabled) delete next[key];
                  else {
                    const initial = field.kind === "lines" ? [] : field.kind === "enum" ? field.options[0]
                      : field.kind === "text" ? "" : null;
                    Object.assign(next, toForm({ [key]: field }, { [key]: key === "tableIds" ? [] : effectiveValue ?? initial }));
                  }
                  set(next);
                }} />
                {t("world.override")} {fieldLabel(key)}
              </label>
              {enabled && nested({ [key]: field }, overrides, set)}
              {effectiveValue !== undefined && <div className="world-effective">
                <span>{t(enabled ? "world.effective" : "world.inherited")} </span>
                {key === "tableIds" && Array.isArray(effectiveValue) && effectiveValue.length > 0
                  ? <ZoneTableNames campaignId={campaignId} ids={effectiveValue} />
                  : field.kind === "entity" && typeof effectiveValue === "string"
                  ? <EffectiveEntity campaignId={campaignId} id={effectiveValue} />
                  : field.kind === "culture" && typeof effectiveValue === "string"
                    ? cultures.find(culture => culture.id === effectiveValue)?.name ?? effectiveValue
                    : (Array.isArray(shown) ? shown.join(", ") : shown == null ? "" : String(shown)) || t("world.none")}
              </div>}
            </div>;
          })}
        </fieldset>;
        break;
      }
      case "rows": {
        const items = value as FormData[];
        control = <fieldset className="world-full"><legend>{fieldLabel(name)}</legend>
          {items.map((row, index) => <div className="world-line" key={index}>
            {nested(spec.fields, row, next => set(items.map((old, i) => i === index ? next : old)))}
            <div className="world-row">
              <button type="button" disabled={index === 0} onClick={() => {
                const reordered = [...items];
                reordered.splice(index, 1);
                reordered.splice(index - 1, 0, row);
                set(reordered);
              }}>{t("world.moveUp")}</button>
              <button type="button" onClick={() => set(items.filter((_, i) => i !== index))}>{t("world.remove")}</button>
            </div>
          </div>)}
          <button type="button" onClick={() => set([...items, toForm(spec.fields, spec.defaults)])}>{t("world.addRow")}</button>
        </fieldset>;
        break;
      }
      case "entity":
        control = <div className="world-field">
          <span>{fieldLabel(name)}</span>
          <EntityPicker key={String(value)} campaignId={campaignId} value={value as string | null} types={spec.types}
            label={fieldLabel(name)} onChange={set} />
        </div>;
        break;
      case "culture":
        control = <CultureSelect cultures={cultures} value={value as string | null} onChange={set} />;
        break;
      case "boolean":
        control = <label className="world-check"><input type="checkbox" checked={Boolean(value)} onChange={event => set(event.target.checked)} />
          {fieldLabel(name)}</label>;
        break;
      case "enum":
      case "nullableEnum":
        control = <Field name={name}><select value={String(value ?? "")} onChange={event => set(event.target.value || null)}>
          {spec.kind === "nullableEnum" && <option value="">{t("world.none")}</option>}
          {spec.options.map(option => <option key={option} value={option}>{optionLabel(option)}</option>)}
        </select></Field>;
        break;
      case "number":
      case "optionalNumber":
      case "nullableNumber":
        control = <Field name={name}><input type="number" step={1} required={spec.kind === "number"}
          min={name === "level" ? 1 : name === "priceCp" || name === "quantity" ? 0 : undefined}
          max={name === "level" ? 20 : undefined}
          value={typeof value === "number" ? value : ""} onChange={event => {
            const number = event.target.valueAsNumber;
            set(Number.isNaN(number) ? (spec.kind === "nullableNumber" ? null : undefined) : number);
          }} /></Field>;
        break;
      case "lines":
        if (name === "tableIds") {
          control = <ZoneTablePicker campaignId={campaignId} value={String(value ?? "")} onChange={set} />;
          break;
        }
        // Other line fields use the same textarea as JSON.
      case "json":
        control = <Field name={name}><textarea rows={spec.kind === "json" ? 8 : 3}
          value={String(value ?? "")} onChange={event => set(event.target.value)} /></Field>;
        break;
      default:
        control = <Field name={name}><input value={String(value ?? "")} list={name === "biome" ? biomeOptions : undefined}
          onChange={event => set(event.target.value || (spec.kind === "nullable" ? null : ""))} />
          {name === "biome" && <datalist id={biomeOptions}>
            {BUILTIN_BIOMES.map(biome => <option value={biome} key={biome} />)}
          </datalist>}
        </Field>;
    }
    return <FieldSlot key={name} full={["group", "overrides", "rows", "json"].includes(spec.kind)}>{control}</FieldSlot>;
  })}</div>;
}

function FieldSlot({ full, children }: { full: boolean; children: ReactNode }) {
  return <div className={full ? "world-full" : undefined}>{children}</div>;
}


function EffectiveEntity({ campaignId, id }: { campaignId: string; id: string }) {
  const result = useRequest<Entity>(entitiesPath(campaignId) + "/" + encodeURIComponent(id));
  return <Link to={worldUrl(campaignId, id)}>{result?.data?.name ?? id}</Link>;
}
