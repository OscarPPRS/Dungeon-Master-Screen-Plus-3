import { useState } from "react";
import { newSyncFields, type NameCulture } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { Field, MutationError, useMutation } from "./controls.js";
import { CultureSelect } from "./DataFields.js";
import { splitLines } from "./entityForm.js";
import { culturesPath, remove, save } from "./requests.js";

interface CultureProps {
  campaignId: string;
  cultures: NameCulture[];
  refresh: () => void;
}

export function NameCultures({ campaignId, cultures, refresh }: CultureProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const [drawn, setDrawn] = useState("");
  const record = cultures.find(culture => culture.id === selected);
  return <section className="world-panel">
    <h2>{t("world.cultures")}</h2>
    <p>{t("world.cultureHelp")}</p>
    <CultureSelect value={selected} cultures={cultures} emptyLabel={t("world.newCulture")}
      onChange={id => { setSelected(id); setDrawn(""); }} />
    <CultureEditor key={record ? record.id + ":" + record.version : "new"} {...{ campaignId, record, refresh }}
      onSaved={culture => setSelected(culture.id)} onDeleted={() => { setSelected(null); setDrawn(""); }} />
    {record && <div key={record.id} className="world-stack">
      <DrawName campaignId={campaignId} cultures={cultures} refresh={refresh} defaultCultureId={record.id} onDraw={setDrawn} />
      {drawn && <output>{drawn}</output>}
    </div>}
  </section>;
}

function CultureEditor({ campaignId, record, refresh, onSaved, onDeleted }: {
  campaignId: string; record?: NameCulture | undefined; refresh: () => void; onSaved: (culture: NameCulture) => void; onDeleted: () => void;
}) {
  const [name, setName] = useState(record?.name ?? "");
  const [lists, setLists] = useState(() => Object.entries(record?.lists ?? {}).map(([title, names]) => ({
    title, names: names.join("\n"),
  })));
  const mutation = useMutation();
  const valid = name.trim() && lists.every(list => list.title.trim()) &&
    new Set(lists.map(list => list.title.trim())).size === lists.length;

  return <form className="world-stack" onSubmit={event => {
    event.preventDefault();
    if (!valid) return;
    void mutation.run(async () => {
      const culture = await save<NameCulture>(culturesPath(campaignId) + (record ? "/" + record.id : ""), {
        ...(record ?? newSyncFields()), campaignId, name: name.trim(),
        lists: Object.fromEntries(lists.map(list => [list.title.trim(), splitLines(list.names)])),
      }, !!record);
      onSaved(culture);
      refresh();
    });
  }}>
    <h3>{t(record ? "world.editCulture" : "world.newCulture")}</h3>
    <fieldset disabled={mutation.busy} className="world-stack world-plain">
      <Field name="name"><input required value={name} onChange={event => setName(event.target.value)} /></Field>
      <small>{t("world.cultureListHelp")}</small>
      {lists.map((list, index) => <fieldset key={index} className="world-line">
        <legend>{t("world.nameList")}</legend>
        <Field name="listTitle"><input required value={list.title} onChange={event => {
          setLists(lists.map((entry, i) => i === index ? { ...entry, title: event.target.value } : entry));
        }} /></Field>
        <Field name="names"><textarea rows={5} value={list.names} onChange={event => {
          setLists(lists.map((entry, i) => i === index ? { ...entry, names: event.target.value } : entry));
        }} /></Field>
        <ul className="world-name-preview">
          {splitLines(list.names).map((value, i) => <li key={i}>
            {record?.used.includes(value) ? <s>{value}</s> : value}
          </li>)}
        </ul>
        <button type="button" onClick={() => setLists(lists.filter((_, i) => i !== index))}>{t("world.remove")}</button>
      </fieldset>)}
      {!!lists.length && new Set(lists.map(list => list.title.trim())).size !== lists.length &&
        <p role="alert">{t("world.uniqueLists")}</p>}
      <div className="world-row">
        <button type="button" onClick={() => setLists([...lists, { title: "", names: "" }])}>{t("world.addList")}</button>
        <button disabled={!valid}>{t("world.save")}</button>
        {record && <button type="button" onClick={() => {
          if (!window.confirm(t("world.confirmDeleteCulture") + "\n\n" + record.name)) return;
          void mutation.run(async () => {
            await remove(culturesPath(campaignId) + "/" + record.id, record.version);
            onDeleted();
            refresh();
          });
        }}>{t("world.deleteCulture")}</button>}
      </div>
    </fieldset>
    <MutationError error={mutation.error} reload={refresh} />
  </form>;
}

export function DrawName({ campaignId, cultures, refresh, onDraw, defaultCultureId }: CultureProps & {
  onDraw: (name: string) => void; defaultCultureId?: string | null | undefined;
}) {
  const [choice, setCultureId] = useState<string | null>();
  const cultureId = choice === undefined ? defaultCultureId ?? null : choice;
  const [list, setList] = useState("");
  const culture = cultures.find(entry => entry.id === cultureId);
  const lists = Object.keys(culture?.lists ?? {});
  const selected = lists.includes(list) ? list : lists[0];
  const mutation = useMutation();

  return <fieldset className="world-line" disabled={mutation.busy}>
    <legend>{t("world.drawName")}</legend>
    {cultures.length ? <div className="world-row">
      <CultureSelect cultures={cultures} value={cultureId} onChange={id => { setCultureId(id); setList(""); }} />
      <Field name="listTitle"><select value={selected ?? ""} onChange={event => setList(event.target.value)}>
        {!lists.length && <option value="">{t("world.none")}</option>}
        {lists.map(title => <option key={title} value={title}>{title}</option>)}
      </select></Field>
      <button type="button" disabled={!selected || !culture} onClick={() => {
        if (!selected || !culture) return;
        void mutation.run(async () => {
          const result = await save<{ name: string }>(culturesPath(campaignId) + "/" + culture.id + "/draw", { list: selected });
          onDraw(result.name);
          refresh();
        });
      }}>{t("world.drawName")}</button>
    </div> : <p>{t("world.noCultures")}</p>}
    <small>{t("world.drawHint")}</small>
    <MutationError error={mutation.error} />
  </fieldset>;
}
