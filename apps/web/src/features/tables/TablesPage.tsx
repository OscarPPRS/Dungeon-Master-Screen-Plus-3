import { Link, useSearchParams } from "react-router-dom";
import { useState } from "react";
import { MAX_ENTRIES, MAX_WEIGHT, tableDie, tableNameKey, tableRanges, type RandomTable, type TableContent, type TableRoll } from "@dmsp/generators";
import { newUuid, type Entity, type ZoneProfile } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import {
  arrayMove, Badge, Button, Card, CardGrid, Chip, DragHandle, EmptyState, Icon, IconButton, SkeletonCard,
  useConfirm, useSortable, useToast,
} from "../../core/ui/index.js";
import { biomeLabel } from "../generate/WorldGeneratorPage.js";
import { EntityPicker } from "../world/EntityPicker.js";
import { campaignKey, entitiesPath, errorText, remove, save, sortedByName, useRequest } from "../world/requests.js";
import { documentEntries } from "./from-document.js";
import { tablesPath } from "./requests.js";
import "./tables.css";

type ZoneTables = { profile: ZoneProfile; tables: RandomTable[] };
type HistoryRoll = { key: string; table: RandomTable; result: TableRoll };

function TablesPage({ manage = false }: { manage?: boolean }) {
  const [params, setParams] = useSearchParams();
  const activeCampaign = params.get("campaign") ?? localStorage.getItem(campaignKey);
  return <TableLibraries key={activeCampaign ?? "global"} activeCampaign={activeCampaign} manage={manage}
    global={params.get("scope") === "global"} setGlobal={global => setParams(previous => {
      const next = new URLSearchParams(previous);
      if (global) next.set("scope", "global");
      else next.delete("scope");
      return next;
    }, { replace: true })} />;
}

function TableLibraries({ activeCampaign, manage, global, setGlobal }: {
  activeCampaign: string | null; manage: boolean; global: boolean; setGlobal: (global: boolean) => void;
}) {
  const [history, setHistory] = useState<HistoryRoll[]>([]);
  const campaignId = global ? null : activeCampaign || null;
  return <section className="tables-page">
    <h2 className="sr-only">{t("tables.title")}</h2>
    {activeCampaign && <div className="ui-segmented tables-scope" role="group" aria-label={t("tables.scope")}>
      <Button variant="ghost" aria-pressed={!global} onClick={() => setGlobal(false)}>{t("tables.thisCampaign")}</Button>
      <Button variant="ghost" aria-pressed={global} onClick={() => setGlobal(true)}>{t("tables.global")}</Button>
    </div>}
    <TableWorkspace key={campaignId ?? "global"} campaignId={campaignId} manage={manage}
      history={history} onRoll={roll => setHistory(previous => [roll, ...previous].slice(0, 10))} />
  </section>;
}

function TableWorkspace({ campaignId, manage, history, onRoll }: {
  campaignId: string | null; manage: boolean; history: HistoryRoll[]; onRoll: (roll: HistoryRoll) => void;
}) {
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<RandomTable | "new" | null>(null);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [confirmDialog, confirm] = useConfirm();
  const toast = useToast();
  const path = tablesPath(campaignId);
  // `?fromDocument=<id>`: a new table filled in from the lines of that document.
  const [params, setParams] = useSearchParams();
  const documentId = manage && campaignId ? params.get("fromDocument") : null;
  const source = useRequest<Entity>(documentId ? entitiesPath(campaignId!) + "/" + encodeURIComponent(documentId) : null);
  const closeEditor = () => {
    setEditing(null);
    setError(undefined);
    if (documentId) setParams(previous => {
      const next = new URLSearchParams(previous);
      next.delete("fromDocument");
      return next;
    }, { replace: true });
  };
  const list = useRequest<RandomTable[]>(path, revision, true, 0, true);
  const globals = useRequest<RandomTable[]>(manage && campaignId ? tablesPath(null) : null, revision, true);
  const zone = useRequest<ZoneTables>(zoneId ? path + "/zone/" + encodeURIComponent(zoneId) : null, revision);
  const items = zoneId ? zone?.data?.tables : list?.data && sortedByName(list.data);
  const failure = error ?? source?.error ?? zone?.error ?? list?.error;
  const visible = items && (items.length > 8 ? items.filter(table => tableNameKey(table.name).includes(tableNameKey(filter))) : items);
  const library = sortedByName([...(list?.data ?? []), ...(globals?.data ?? [])]);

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

  function roll(table: RandomTable) {
    void perform(async () => {
      const result = await save<TableRoll>(tablesPath(table.campaignId) + "/" + table.id + "/roll", { version: table.version });
      onRoll({ key: newUuid(), table, result });
    });
  }

  function editor(table?: RandomTable, initial?: TableContent) {
    return <TableEditor key={table?.id ?? "new"} table={table} initial={initial} busy={busy} library={library}
      onCancel={closeEditor}
      onSave={content => void perform(async () => {
        if (table) await save(path + "/" + table.id, { ...content, version: table.version }, true);
        else await save(path, { ...content, id: newUuid() });
        closeEditor();
        setRevision(value => value + 1);
        toast.success(t("tables.saved"));
      })}
      onDelete={table ? async () => {
        if (!await confirm({ title: t("tables.delete"), message: t("tables.deletePrompt"), tone: "danger" })) return;
        void perform(async () => {
          await remove(path + "/" + table.id, table.version);
          setEditing(null);
          setRevision(value => value + 1);
        });
      } : undefined} />;
  }

  const manageUrl = "/manage/generators" + (campaignId ? "?campaign=" + encodeURIComponent(campaignId) : "");
  return <>
    {confirmDialog}
    {campaignId && !manage && <div className="tables-zone">
      <span><Icon name="pin" /> {t("tables.zone")}</span>
      <EntityPicker campaignId={campaignId} value={zoneId} types={["location"]}
        label={t("tables.zone")} onChange={id => { setZoneId(id); setError(undefined); }} />
      {zone?.data && <Chip icon="pin">{biomeLabel(zone.data.profile.biome)}</Chip>}
    </div>}
    {failure && <p role="alert">{failure}</p>}
    {!items && !failure && <SkeletonCard />}
    {items?.length === 0 && !editing && !documentId && <EmptyState icon="dice" title={t("tables.first")}
      action={manage ? <Button variant="primary" icon="plus" onClick={() => setEditing("new")}>{t("tables.create")}</Button>
        : <Link to={manageUrl}>{t("tables.create")}</Link>} />}
    {manage && Boolean(items?.length) && !editing && !documentId && <Button variant="primary" icon="plus" onClick={() => setEditing("new")}>{t("tables.create")}</Button>}
    {editing === "new" && editor()}
    {documentId && source?.data && editor(undefined, {
      name: source.data.name, entries: documentEntries(source.data.body),
    })}
    {Boolean(items && items.length > 8) && <label>{t("tables.filter")}<input type="search" value={filter}
      onChange={event => setFilter(event.target.value)} /></label>}
    <div className="tables-workspace">
      <CardGrid>{visible?.map(table => <Card key={table.id} title={table.name}
        className={typeof editing === "object" && editing?.id === table.id ? "tables-editing-card" : undefined} footer={
        <div className="tables-actions">
          <Button icon="dice" disabled={busy || Boolean(editing)} onClick={() => roll(table)}>{t("tables.roll")}</Button>
          {manage && <IconButton icon="edit" label={t("tables.edit")} disabled={busy || Boolean(editing)} onClick={() => setEditing(table)} />}
        </div>}>
        {typeof editing === "object" && editing?.id === table.id && editor(editing)}
      </Card>)}</CardGrid>
      {history.length > 0 && <aside className={manage ? "tables-history" : "tables-history tables-history-table"} aria-label={t("tables.history")}>
        <details open>
          <summary>{t("tables.history")}</summary>
          <div className="tables-history-list">{history.map(({ key, table, result }) => <Card key={key} className="anim-pop"
            title={table.name} footer={<div className="tables-actions">
              <IconButton icon="dice" label={t("tables.roll")} disabled={busy || Boolean(editing)}
                onClick={() => roll(items?.find(row => row.id === table.id) ?? table)} />
              <IconButton icon="scroll" label={t("tables.copy")} onClick={() => {
                void navigator.clipboard.writeText(result.entry.text).then(() => toast.success(t("tables.copied")),
                  () => toast.error(t("tables.copyFailed")));
              }} />
            </div>}>
            <output>
              {table.entries.length > 1 && <span className="world-muted">{tableDie(result.totalWeight)}: {result.roll}</span>}
              <strong>{result.entry.text}</strong>
              {result.references?.map(({ name, roll }, index) => <Chip key={index}>{name}: {roll}</Chip>)}
              {result.issues?.map(issue => <Badge key={issue} tone="warning">{t(`tables.reference.${issue}`)}</Badge>)}
            </output>
          </Card>)}</div>
        </details>
      </aside>}
    </div>
  </>;
}

type EditorRow = TableContent["entries"][number] & { id: string };
const editorRow = (entry = { text: "", weight: 1 }): EditorRow => ({ ...entry, id: newUuid() });

function TableEditor({ table, initial, busy, library, onSave, onCancel, onDelete }: {
  table?: RandomTable; initial?: TableContent; busy: boolean; library: RandomTable[];
  onSave: (content: TableContent) => void; onCancel: () => void; onDelete?: () => void;
}) {
  const [name, setName] = useState((table ?? initial)?.name ?? "");
  const [rows, setRows] = useState(() => (table?.entries ?? (initial?.entries.length ? initial.entries : undefined) ?? [{ text: "", weight: 1 }]).map(editorRow));
  const [lines, setLines] = useState("");
  const [selectedRow, setSelectedRow] = useState<string>();
  const { ranges, total } = tableRanges(rows);
  const duplicate = library.some(other => other.id !== table?.id && tableNameKey(other.name) === tableNameKey(name));
  const sortable = useSortable({ items: rows, getKey: row => row.id, getLabel: row => row.text,
    onReorder: (from, to) => setRows(previous => arrayMove(previous, from, to)), disabled: busy });
  const update = (id: string, patch: Partial<EditorRow>) => setRows(previous => previous.map(row => row.id === id ? { ...row, ...patch } : row));

  function paste() {
    const incoming = lines.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const previous = rows.length === 1 && !rows[0]?.text.trim() ? [] : rows;
    setRows([...previous, ...incoming.slice(0, MAX_ENTRIES - previous.length).map(text => editorRow({ text: text.slice(0, 4000), weight: 1 }))]);
    setLines("");
  }

  return <form onSubmit={event => {
    event.preventDefault();
    onSave({ name, entries: rows.map(({ text, weight }) => ({ text, weight })) });
  }}>
    <fieldset disabled={busy}>
      <legend>{t(table ? "tables.edit" : "tables.create")}</legend>
      <label>{t("tables.name")}<input value={name} required maxLength={200} onChange={event => setName(event.target.value)} /></label>
      {duplicate && <Badge tone="warning">{t("tables.duplicate")}</Badge>}
      <div className="tables-entry tables-entry-heading" aria-hidden="true">
        <span /><span>{t("tables.range")}</span><span>{t("tables.entry")}</span><span>{t("tables.weight")}</span>
      </div>
      {rows.map((entry, index) => {
        const [first, last] = ranges[index]!;
        const props = sortable.itemProps(entry, index);
        return <div key={entry.id} {...props} className={props.className + " tables-entry"}>
          <DragHandle {...sortable.handleProps(entry, index)} />
          <span>{first === last ? first : first < last ? `${first}–${last}` : "—"}</span>
          <div>
            <textarea aria-label={t("tables.entry")} value={entry.text} required maxLength={4000}
              onFocus={() => setSelectedRow(entry.id)} onChange={event => update(entry.id, { text: event.target.value })} />
            {[...entry.text.matchAll(/\[\[([^\[\]\r\n]+)\]\]/g)].map((match, i) => <Chip key={i}>{match[1]}</Chip>)}
          </div>
          <input aria-label={t("tables.weight")} type="number" value={Number.isNaN(entry.weight) ? "" : entry.weight}
            required min={1} max={MAX_WEIGHT} step={1} onChange={event => update(entry.id, { weight: event.target.valueAsNumber })} />
          <IconButton label={t("world.remove")} icon="delete" disabled={rows.length === 1}
            onClick={() => setRows(previous => previous.filter(row => row.id !== entry.id))} />
        </div>;
      })}
      {sortable.status}
      <p className="world-muted">{tableDie(total)}</p>
      {library.length > 0 && <label>{t("tables.insert")}<select value="" onChange={event => {
        const reference = library.find(row => row.id === event.target.value);
        const row = rows.find(row => row.id === selectedRow) ?? rows.at(-1);
        if (reference && row) update(row.id, { text: [row.text, `[[${reference.name}]]`].filter(Boolean).join(" ").slice(0, 4000) });
      }}>
        <option value="">{t("world.none")}</option>
        {library.filter(row => row.id !== table?.id).map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>}
      <details>
        <summary>{t("tables.paste")}</summary>
        <textarea aria-label={t("tables.paste")} value={lines} onChange={event => setLines(event.target.value)} />
        <Button onClick={paste} disabled={!lines.trim() || rows.length >= MAX_ENTRIES}>{t("tables.paste")}</Button>
      </details>
      <div className="tables-actions">
        <Button icon="plus" disabled={rows.length >= MAX_ENTRIES} onClick={() => setRows(previous => [...previous, editorRow()])}>{t("world.addRow")}</Button>
        <Button type="submit" variant="primary" icon="save">{t("tables.save")}</Button>
        <Button onClick={onCancel}>{t("tables.cancel")}</Button>
        {onDelete && <Button variant="danger" icon="delete" onClick={() => void onDelete()}>{t("tables.delete")}</Button>}
      </div>
    </fieldset>
  </form>;
}

export const ManageTables = () => <TablesPage manage />;
export const TableTables = () => <TablesPage />;

