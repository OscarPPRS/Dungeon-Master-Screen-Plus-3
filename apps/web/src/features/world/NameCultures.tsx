import { useState } from "react";
import { newSyncFields, type NameCulture } from "@dmsp/shared";
import { Badge, Button, Card, CardGrid, Chip, IconButton, useConfirm } from "../../core/ui/index.js";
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
  function select(id: string | null) {
    setSelected(id);
    setDrawn("");
  }

  return <section className="world-panel world-stack">
    <h2>{t("world.cultures")}</h2>
    <div className="world-columns">
      <div className="world-stack">
        <Button icon="plus" onClick={() => select(null)}>{t("world.newCulture")}</Button>
        <CardGrid as="ul" view="list">{cultures.map(culture => {
          const lists = Object.values(culture.lists);
          return <Card as="li" key={culture.id} icon="users" selected={selected === culture.id}
            title={<Button onClick={() => select(culture.id)}>{culture.name}</Button>}
            meta={<><Badge>{t("world.listCount").replace("{number}", String(lists.length))}</Badge>
              <Badge>{t("world.usedCount").replace("{used}", String(culture.used.length))
                .replace("{total}", String(new Set(lists.flat()).size))}</Badge></>} />;
        })}</CardGrid>
      </div>
      <div className="world-stack">
        <CultureEditor key={record ? record.id + ":" + record.version : "new"} {...{ campaignId, record, refresh }}
          onSaved={culture => select(culture.id)} onDeleted={() => select(null)} />
        {record && <div key={record.id} className="world-stack">
          <DrawName campaignId={campaignId} cultures={cultures} refresh={refresh} defaultCultureId={record.id} onDraw={setDrawn} />
          {drawn && <output>{drawn}</output>}
        </div>}
      </div>
    </div>
  </section>;
}

function CultureEditor({ campaignId, record, refresh, onSaved, onDeleted }: {
  campaignId: string; record?: NameCulture | undefined; refresh: () => void; onSaved: (culture: NameCulture) => void; onDeleted: () => void;
}) {
  const [name, setName] = useState(record?.name ?? "");
  const [dialog, confirm] = useConfirm();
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
    {dialog}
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
            <Chip>{record?.used.includes(value) ? <s>{value}</s> : value}</Chip>
          </li>)}
        </ul>
        <button type="button" onClick={() => setLists(lists.filter((_, i) => i !== index))}>{t("world.remove")}</button>
      </fieldset>)}
      {!!lists.length && new Set(lists.map(list => list.title.trim())).size !== lists.length &&
        <p role="alert">{t("world.uniqueLists")}</p>}
      <div className="world-row">
        <button type="button" onClick={() => setLists([...lists, { title: "", names: "" }])}>{t("world.addList")}</button>
        <button disabled={!valid}>{t("world.save")}</button>
        {record && <button type="button" onClick={async () => {
          if (!await confirm({ title: t("world.confirmDeleteCulture"), message: record.name, tone: "danger" })) return;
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

export function DrawName({ campaignId, cultures, refresh, onDraw, defaultCultureId, compact }: CultureProps & {
  compact?: boolean;
  onDraw: (name: string) => void; defaultCultureId?: string | null | undefined;
}) {
  const [choice, setCultureId] = useState<string | null>();
  const cultureId = choice === undefined ? defaultCultureId ?? null : choice;
  const [list, setList] = useState("");
  const [open, setOpen] = useState(!compact);
  const [candidates, setCandidates] = useState<{ cultureId: string; list: string; names: string[] }>();
  const culture = cultures.find(entry => entry.id === cultureId);
  const lists = Object.keys(culture?.lists ?? {});
  const selected = lists.includes(list) ? list : lists[0];
  const mutation = useMutation();

  return <>
    {compact && <IconButton icon="dice" label={t("world.drawName")} pressed={open} onClick={() => setOpen(!open)} />}
    {open && <fieldset className="world-line" disabled={mutation.busy}>
    <legend>{t("world.drawName")}</legend>
    {cultures.length ? <div className="world-row">
      <CultureSelect cultures={cultures} value={cultureId} onChange={id => { setCultureId(id); setList(""); }} />
      <Field name="listTitle"><select value={selected ?? ""} onChange={event => setList(event.target.value)}>
        {!lists.length && <option value="">{t("world.none")}</option>}
        {lists.map(title => <option key={title} value={title}>{title}</option>)}
      </select></Field>
      <Button disabled={!selected || !culture} onClick={() => {
        if (!selected || !culture) return;
        const names = [...new Set(culture.lists[selected])].filter(name => !culture.used.includes(name));
        const sampled = Array.from({ length: Math.min(5, names.length) }, () =>
          names.splice(Math.floor(Math.random() * names.length), 1)[0]!);
        setCandidates({ cultureId: culture.id, list: selected, names: sampled });
      }}>{t("world.drawName")}</Button>
    </div> : <p>{t("world.noCultures")}</p>}
    {candidates?.cultureId === cultureId && candidates.list === selected &&
      <div className="world-row">{candidates.names.length ? candidates.names.map(name =>
        <Button key={name} onClick={() => void mutation.run(async () => {
          await save(culturesPath(campaignId) + "/" + candidates.cultureId + "/draw", { list: candidates.list, name });
          onDraw(name);
          setCandidates(undefined);
          if (compact) setOpen(false);
          refresh();
        })}>{name}</Button>) : <p>{t("world.exhausted")}</p>}</div>}
    <MutationError error={mutation.error} />
    </fieldset>}
  </>;
}
