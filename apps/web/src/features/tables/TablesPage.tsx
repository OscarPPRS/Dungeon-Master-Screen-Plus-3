import { Link, useSearchParams } from "react-router-dom";
import { useState, type FormEvent } from "react";
import { MAX_ENTRIES, MAX_WEIGHT, type RandomTable, type TableContent, type TableRoll } from "@dmsp/generators";
import { ROUTES, type Campaign, type ZoneProfile } from "@dmsp/shared";
import { api } from "../../core/api.js";
import { t } from "../../core/i18n.js";
import { EntityPicker } from "../world/EntityPicker.js";
import { campaignKey, errorText, remove, save, sortedByName, useRequest } from "../world/requests.js";
import { tablesPath } from "./requests.js";
import "./tables.css";

type ZoneTables = { profile: ZoneProfile; tables: RandomTable[] };
const blankTable = (): TableContent => ({ name: "", entries: [{ text: "", weight: 1 }] });

function TablesPage({ manage = false }: { manage?: boolean }) {
  const [params] = useSearchParams();
  const [scope, setScope] = useState(params.get("campaign") ?? localStorage.getItem(campaignKey) ?? "");
  const campaigns = useRequest<Campaign[]>(ROUTES.campaigns, 0, true);
  const options = sortedByName(campaigns?.data ?? []);
  const campaignId = options.some(campaign => campaign.id === scope) ? scope : null;

  return <section className="tables-page">
    <h1>{t("tables.title")}</h1>
    <Link to={"world" + (campaignId ? "?campaign=" + campaignId : "")}>{t("generate.world.title")}</Link>
    <label>{t("tables.scope")}
      <select value={campaignId ?? ""} onChange={event => setScope(event.target.value)}>
        <option value="">{t("tables.global")}</option>
        {options.map(campaign => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
      </select>
    </label>
    {campaigns?.error && <p role="alert">{campaigns.error}</p>}
    <TableWorkspace key={campaignId ?? "global"} campaignId={campaignId} manage={manage} />
  </section>;
}

function TableWorkspace({ campaignId, manage }: { campaignId: string | null; manage: boolean }) {
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<RandomTable | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<TableRoll>();
  const path = tablesPath(campaignId);
  const list = useRequest<RandomTable[]>(zoneId ? null : path, revision, true);
  const zone = useRequest<ZoneTables>(zoneId ? path + "/zone/" + encodeURIComponent(zoneId) : null, revision);
  const items = zoneId ? zone?.data?.tables : list?.data && sortedByName(list.data);
  const failure = error ?? zone?.error ?? list?.error;

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  return <>
    {campaignId && !manage && <EntityPicker campaignId={campaignId} value={zoneId} types={["location"]}
      label={t("tables.zone")} onChange={id => { setZoneId(id); setResult(undefined); setError(undefined); }} />}
    {zone?.data && <p>{t("tables.biome")} {zone.data.profile.biome}</p>}
    {failure && <p role="alert">{failure}</p>}
    {!items && !failure && <p role="status">{t("world.loading")}</p>}
    {items?.length === 0 && <p>{t("tables.empty")}</p>}
    {manage && editing === null && <button type="button" disabled={busy} onClick={() => setEditing("new")}>
      {t("tables.create")}
    </button>}
    {editing && <TableEditor key={editing === "new" ? "new" : editing.id}
      table={editing === "new" ? undefined : editing} busy={busy}
      onCancel={() => { setEditing(null); setError(undefined); }}
      onSave={content => void perform(async () => {
        if (editing === "new") await save(path, { ...content, id: crypto.randomUUID() });
        else await save(path + "/" + editing.id, { ...content, version: editing.version }, true);
        setEditing(null);
        setRevision(value => value + 1);
      })}
      onDelete={editing !== "new" ? () => void perform(async () => {
        await remove(path + "/" + editing.id, editing.version);
        setEditing(null);
        setResult(undefined);
        setRevision(value => value + 1);
      }) : undefined} />}
    <ul className="tables-list">{items?.map(table => <li key={table.id}>
      <strong>{table.name}</strong>
      <button type="button" disabled={busy || editing !== null} onClick={() => {
        setResult(undefined);
        void perform(async () => setResult(await api<TableRoll>(tablesPath(table.campaignId) + "/" + table.id + "/roll", {
          method: "POST", body: JSON.stringify({ version: table.version }),
        })));
      }}>{t("tables.roll")}</button>
      {manage && <button type="button" disabled={busy || editing !== null} onClick={() => setEditing(table)}>{t("tables.edit")}</button>}
      {result?.tableId === table.id && result.version === table.version && <output>
        <strong>{result.entry.text}</strong>
        <span>{t("tables.ticket")} {result.roll} / {result.totalWeight} · {t("tables.range")} {result.range.join("–")}</span>
      </output>}
    </li>)}</ul>
  </>;
}

function TableEditor({ table, busy, onSave, onCancel, onDelete }: {
  table?: RandomTable;
  busy: boolean;
  onSave: (content: TableContent) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [draft, setDraft] = useState<TableContent>(table ? { name: table.name, entries: table.entries } : blankTable);
  const [confirm, setConfirm] = useState(false);
  const setEntries = (entries: TableContent["entries"]) => setDraft(old => ({ ...old, entries }));
  const submit = (event: FormEvent) => { event.preventDefault(); onSave(draft); };

  return <form onSubmit={submit}>
    <fieldset disabled={busy}>
      <legend>{t(table ? "tables.edit" : "tables.create")}</legend>
      <label>{t("tables.name")}<input value={draft.name} required maxLength={200}
        onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
      {draft.entries.map((entry, index) => <div className="tables-entry" key={index}>
        <label>{t("tables.entry")}<textarea value={entry.text} required maxLength={4000}
          onChange={event => setEntries(draft.entries.map((old, i) => i === index ? { ...old, text: event.target.value } : old))} /></label>
        <label>{t("tables.weight")}<input type="number" value={Number.isNaN(entry.weight) ? "" : entry.weight}
          required min={1} max={MAX_WEIGHT} step={1}
          onChange={event => setEntries(draft.entries.map((old, i) => i === index ? { ...old, weight: event.target.valueAsNumber } : old))} /></label>
        <button type="button" disabled={draft.entries.length === 1}
          onClick={() => setEntries(draft.entries.filter((_, i) => i !== index))}>{t("world.remove")}</button>
      </div>)}
      <div className="tables-actions">
        <button type="button" disabled={draft.entries.length >= MAX_ENTRIES}
          onClick={() => setEntries([...draft.entries, { text: "", weight: 1 }])}>{t("world.addRow")}</button>
        <button type="submit">{t("tables.save")}</button>
        <button type="button" onClick={onCancel}>{t("tables.cancel")}</button>
        {onDelete && <button type="button" onClick={() => setConfirm(true)}>{t("tables.delete")}</button>}
      </div>
      {confirm && <div className="tables-actions">
        <span>{t("tables.deletePrompt")}</span>
        <button type="button" onClick={onDelete}>{t("tables.delete")}</button>
        <button type="button" onClick={() => setConfirm(false)}>{t("tables.cancel")}</button>
      </div>}
    </fieldset>
  </form>;
}

export const ManageTables = () => <TablesPage manage />;
export const TableTables = () => <TablesPage />;
