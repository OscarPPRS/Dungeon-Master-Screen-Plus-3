import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { BUILTIN_BIOMES, ROUTES, type BookRecord } from "@dmsp/shared";
import { ZoneTableNames, ZoneTablePicker } from "../tables/ZoneTablePicker.js";
import { DatesField } from "../world-clock/EntityDates.js";
import type { DatedEvent, Entity, NameCulture } from "@dmsp/shared";
import { Link } from "react-router-dom";
import { Button, Chip, DragHandle, IconButton, Sortable, arrayMove } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";
import { EntityPicker } from "./EntityPicker.js";
import { refLabel } from "./BookLink.js";
import { Field, RequestStatus, fieldLabel, optionLabel } from "./controls.js";
import { coinUnits, priceParts, toForm, type Fields, type FormData } from "./entityForm.js";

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
  inheritedFrom?: Record<string, string | undefined>;
}

export function DataFields({ campaignId, cultures, fields, form, onChange, effective, inheritedFrom }: DataFieldsProps) {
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
          <div className="world-zone-fields">{Object.entries(spec.fields).map(([key, field]) => {
            const enabled = Object.hasOwn(overrides, key);
            const effectiveValue = effective?.[key];
            const shown = typeof effectiveValue === "string" && (field.kind === "enum" ||
              (key === "biome" && BUILTIN_BIOMES.some(biome => biome === effectiveValue))) ? optionLabel(effectiveValue) : effectiveValue;
            return <div key={key} className="world-override">
              <div className="world-heading">
                <span>{fieldLabel(key)}</span>
                <IconButton icon={enabled ? "undo" : "edit"} label={t(enabled ? "world.resetOverride" : "world.override") + " " + fieldLabel(key)}
                  onClick={() => {
                  const next = { ...overrides };
                  if (enabled) delete next[key];
                  else {
                    const initial = field.kind === "lines" ? [] : field.kind === "enum" ? field.options[0]
                      : field.kind === "text" ? "" : null;
                    Object.assign(next, toForm({ [key]: field }, { [key]: key === "tableIds" ? [] : effectiveValue ?? initial }));
                  }
                  set(next);
                }} />
              </div>
              {enabled && nested({ [key]: field }, overrides, set)}
              {effectiveValue !== undefined && <div className="world-effective" title={!enabled && inheritedFrom?.[key]
                ? t("world.inheritedFrom").replace("{place}", inheritedFrom[key]!) : undefined}>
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
          })}</div>
        </fieldset>;
        break;
      }
      case "rows":
        control = <fieldset className="world-full"><legend>{fieldLabel(name)}</legend>
          <EditableRows rows={value as FormData[]} fields={spec.fields} defaults={spec.defaults}
            campaignId={campaignId} cultures={cultures} onChange={set} />
        </fieldset>;
        break;
      case "bookRefs":
        control = <BookRefsField name={name} kinds={spec.kinds} value={(value ?? []) as string[]} onChange={set} />;
        break;
      case "dates":
        control = <DatesField campaignId={campaignId} value={(value ?? []) as DatedEvent[]} onChange={set} />;
        break;
      case "entity":
        control = <div className="world-field">
          <span className="world-field-label">{fieldLabel(name)}</span>
          <EntityPicker campaignId={campaignId} value={value as string | null} types={spec.types}
            label={fieldLabel(name)} onChange={set} />
        </div>;
        break;
      case "culture":
        control = <CultureSelect cultures={cultures} value={value as string | null} onChange={set} />;
        break;
      case "boolean":
        control = <label className="world-check"><input type="checkbox" checked={Boolean(value)} onChange={event => set(event.target.checked)} />
          <span className="world-field-label">{fieldLabel(name)}</span></label>;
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
        if (["statsRef", "ref", "baseRef"].includes(name)) {
          control = <BookPicker name={name} value={value as string | null} onChange={set} />;
          break;
        }
        control = <Field name={name}><input value={String(value ?? "")} list={name === "biome" ? biomeOptions : undefined}
          onChange={event => set(event.target.value || (spec.kind === "nullable" ? null : ""))} />
          {name === "biome" && <datalist id={biomeOptions}>
            {BUILTIN_BIOMES.map(biome => <option value={biome} key={biome} label={optionLabel(biome)} />)}
          </datalist>}
        </Field>;
    }
    return <FieldSlot key={name} full={["group", "overrides", "rows", "json", "dates", "bookRefs"].includes(spec.kind)}>{control}</FieldSlot>;
  })}</div>;
}

function FieldSlot({ full, children }: { full: boolean; children: ReactNode }) {
  return <div className={full ? "world-full" : undefined}>{children}</div>;
}


function EffectiveEntity({ campaignId, id }: { campaignId: string; id: string }) {
  const result = useRequest<Entity>(entitiesPath(campaignId) + "/" + encodeURIComponent(id));
  return <Link to={worldUrl(campaignId, id)}>{result?.data?.name ?? id}</Link>;
}


function EditableRows({ rows, fields, defaults, campaignId, cultures, onChange }: {
  rows: FormData[]; fields: Fields; defaults: FormData; campaignId: string; cultures: NameCulture[];
  onChange: (rows: FormData[]) => void;
}) {
  const [keys, setKeys] = useState(() => rows.map(() => crypto.randomUUID()));
  const items = rows.map((row, index) => ({ row, key: keys[index]! }));
  const stock = Object.hasOwn(fields, "priceCp");
  function add() {
    setKeys([...keys, crypto.randomUUID()]);
    onChange([...rows, toForm(fields, defaults)]);
  }
  // Like the shop inventory: one header row, cells keep their labels for screen readers only.
  const columns = Object.entries(fields).map(([key, spec]) => spec.kind === "boolean" ? "max-content"
    : ["description", "text"].includes(key) ? "minmax(0, 2fr)" : "minmax(0, 1fr)").join(" ");
  return <div className={stock ? "world-stack world-stock-rows" : "world-stack world-grid-rows"}
    style={stock ? undefined : { "--grid-cols": columns } as CSSProperties}>
    {stock && rows.length > 0 && <div className="world-stock-edit world-stock-head" aria-hidden="true">
      <span />
      <span>{fieldLabel("name")}</span><span>{fieldLabel("ref")}</span><span>{t("world.stockPrice")}</span>
      <span>{t("world.stockQuantity")}</span><span>{t("world.stockDc")}</span><span /><span />
    </div>}
    {!stock && rows.length > 0 && <div className="world-grid-edit world-grid-head" aria-hidden="true">
      <span />{Object.keys(fields).map(key => <span key={key}>{fieldLabel(key)}</span>)}<span />
    </div>}
    <Sortable items={items} getKey={item => item.key}
      getLabel={({ row }) => String(row.name || row.rank || row.text || t("world.entity"))}
      onReorder={(from, to) => { setKeys(arrayMove(keys, from, to)); onChange(arrayMove(rows, from, to)); }}
      renderItem={({ row }, { handle, index }) => {
        const change = (next: FormData) => onChange(rows.map((other, i) => i === index ? next : other));
        return <div className={stock ? "world-stock-edit" : "world-grid-edit"} onKeyDown={event => {
          if (stock && event.key === "Enter" && event.target instanceof HTMLInputElement && index === rows.length - 1) {
            event.preventDefault();
            add();
          }
        }}>
          <DragHandle {...handle} />
          {stock ? <StockFields row={row} change={change} /> :
            <DataFields {...{ campaignId, cultures, fields }} form={row} onChange={change} />}
          <IconButton icon="delete" label={t("world.remove")} onClick={() => {
            setKeys(keys.filter((_, i) => i !== index));
            onChange(rows.filter((_, i) => i !== index));
          }} />
        </div>;
      }} />
    <Button onClick={add}>{t("world.addRow")}</Button>
  </div>;
}

function StockFields({ row, change }: { row: FormData; change: (row: FormData) => void }) {
  const [showNotes, setShowNotes] = useState(() => Boolean(row.notes));
  const [unit, setUnit] = useState(() => priceParts(row.priceCp as number | null).unit);
  const set = (key: string, value: unknown) => change({ ...row, [key]: value });
  const name = String(row.name ?? "");
  const cell = (label: string) => name ? label + " · " + name : label;
  return <>
    <input required aria-label={fieldLabel("name")} value={name} onChange={event => set("name", event.target.value)} />
    <BookPicker compact name="ref" label={cell(fieldLabel("ref"))} value={row.ref as string | null} onChange={value => set("ref", value)} />
    <div className="world-price-edit">
      <input type="number" min={0} step="any" aria-label={cell(t("world.stockPrice"))}
        value={typeof row.priceCp === "number" ? row.priceCp / coinUnits[unit] : ""}
        onChange={event => set("priceCp", Number.isFinite(event.target.valueAsNumber)
          ? Math.round(event.target.valueAsNumber * coinUnits[unit]) : null)} />
      <select aria-label={cell(t("world.priceUnit"))} value={unit} onChange={event => setUnit(event.target.value as keyof typeof coinUnits)}>
        {Object.keys(coinUnits).map(key => <option key={key} value={key}>{t(`world.priceUnit.${key as keyof typeof coinUnits}`)}</option>)}
      </select>
    </div>
    {(["quantity", "hiddenDc"] as const).map(key => <input key={key} type="number" min={0} step={1}
      aria-label={cell(key === "quantity" ? fieldLabel("quantity") : fieldLabel("hiddenDc"))}
      placeholder={key === "quantity" ? "∞" : undefined} title={key === "quantity" ? t("world.stockUnlimited") : undefined}
      value={typeof row[key] === "number" ? row[key] : ""}
      onChange={event => set(key, Number.isNaN(event.target.valueAsNumber) ? null : event.target.valueAsNumber)} />)}
    <IconButton icon="notes" label={cell(fieldLabel("notes"))} pressed={showNotes} onClick={() => setShowNotes(!showNotes)} />
    {showNotes && <div className="world-stock-notes-edit"><textarea rows={2} aria-label={cell(fieldLabel("notes"))}
      placeholder={fieldLabel("notes")} value={String(row.notes ?? "")} onChange={event => set("notes", event.target.value)} /></div>}
  </>;
}


function BookPicker({ name, value, onChange, compact, label = fieldLabel(name) }: {
  name: string; value: string | null; onChange: (value: string | null) => void; compact?: boolean; label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const record = useRequest<BookRecord>(value && !value.startsWith("entity:") ?
    ROUTES.book + "/record?" + new URLSearchParams({ ref: value }) : null);
  const results = useRequest<{ items: Pick<BookRecord, "ref" | "name" | "source">[] }>(
    open && query.trim() ? ROUTES.book + "/search?" + new URLSearchParams({ q: query.trim(), limit: "8" }) : null, 0, false, 150,
  );
  return <div className="world-field world-book-picker" onKeyDown={event => {
    if (open && event.key === "Escape") { event.preventDefault(); setOpen(false); }
  }}>
    {!compact && <span>{label}</span>}
    {value ? <Chip icon="book" removeLabel={record?.data?.name ?? value} onClick={() => { setOpen(!open); setQuery(""); }}
      onRemove={() => { setOpen(false); onChange(null); }}>{record?.data?.name ?? value}</Chip> :
      <Button icon="book" aria-label={compact ? label : undefined} onClick={() => { setOpen(!open); setQuery(""); }}>{t("world.choose")}</Button>}
    {open && <div className="world-panel world-stack world-book-results">
      <input autoFocus type="search" aria-label={t("reference.search")} value={query} onChange={event => setQuery(event.target.value)} />
      {query.trim() && <>
        <RequestStatus result={results} empty={!results?.data?.items.length} />
        {results?.data?.items.map(book => <Button key={book.ref} onClick={() => { onChange(book.ref); setOpen(false); }}>
          {book.name} <small>{book.source}</small>
        </Button>)}
      </>}
      <label className="world-field">{t("world.manualReference")}
        <input value={value ?? ""} onChange={event => onChange(event.target.value || null)} />
      </label>
    </div>}
  </div>;
}

/** Ordered list of book refs (an NPC's spells) picked through the book search, shown as removable chips. */
function BookRefsField({ name, kinds, value, onChange }: {
  name: string; kinds: string; value: string[]; onChange: (value: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [labels, setLabels] = useState<Record<string, string>>({});
  const results = useRequest<{ items: Pick<BookRecord, "ref" | "name" | "source">[] }>(query.trim()
    ? ROUTES.book + "/search?" + new URLSearchParams({ q: query.trim(), kind: kinds, limit: "8", group: "name" }) : null, 0, false, 150);
  const label = (ref: string) => labels[ref] ?? refLabel(ref);
  return <fieldset className="world-full world-book-refs">
    <legend>{fieldLabel(name)}</legend>
    {value.length > 0 && <div className="world-row">{value.map(ref => <Chip key={ref} icon="book"
      removeLabel={label(ref)}
      onRemove={() => onChange(value.filter(other => other !== ref))}>{label(ref)}</Chip>)}</div>}
    <label className="world-field">{t("world.addSpell")}
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} />
    </label>
    {query.trim() && <div className="world-row">
      <RequestStatus result={results} empty={!results?.data?.items.length} />
      {results?.data?.items.filter(book => !value.includes(book.ref)).map(book => <Button key={book.ref} onClick={() => {
        setLabels(previous => ({ ...previous, [book.ref]: book.name }));
        onChange([...value, book.ref]);
        setQuery("");
      }}>{book.name} <small>{book.source}</small></Button>)}
    </div>}
  </fieldset>;
}
