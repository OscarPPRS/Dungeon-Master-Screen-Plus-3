import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ROUTES, type Entity, type EntityOf } from "@dmsp/shared";
import { Badge, Button, DragHandle, EmptyState, Icon, IconButton, PageHeader, arrayMove, useConfirm, useSortable, useToast } from "../../core/ui/index.js";
import { useSavedCampaign } from "../../table-mode/campaign-data.js";
import { useLiveRecords } from "../../sync/use-live.js";
import { t } from "../../core/i18n.js";
import { freshRecord } from "../map/requests.js";
import { campaignKey, entitiesPath, useRequest } from "../world/requests.js";
import { CombatantCard, CombatHp, CombatInitiative, CombatPortrait } from "./CombatantCard.js";
import { CreaturePicker } from "./CreaturePicker.js";
import { addCombatant, applyHp, initiativeOrder, isDefeated, nextTurn, removeCombatant, rollInitiative, type Combatant, type Encounter } from "./model.js";
import { CombatActions, CombatSheet, conditionIcon, conditionLabel } from "./CombatActions.js";
import { CombatSummary, formatLogTime } from "./CombatSummary.js";
import "./combat.css";

export default function CombatPage() {
  const [query, setQuery] = useSearchParams();
  const campaignId = query.get("campaign") ?? localStorage.getItem(campaignKey);
  return <section className="combat">
    <PageHeader title={t("nav.combat")} icon="combat" />
    {campaignId ? <CampaignCombat key={campaignId} campaignId={campaignId} setQuery={setQuery} />
      : <EmptyState title={t("combat.pickCampaign")} />}
  </section>;
}

function CampaignCombat({ campaignId, setQuery }: { campaignId: string; setQuery: ReturnType<typeof useSearchParams>[1] }) {
  const [query] = useSearchParams();
  const path = ROUTES.combats.replace(":campaignId", campaignId);
  const [revision, setRevision] = useState(0);
  const result = useRequest<Encounter[]>(path, revision, true);
  const live = useLiveRecords<Encounter>(campaignId, "combats", result?.data);
  const [name, setName] = useState("");
  const toast = useToast();
  const previousStatus = useRef(live.status);
  useEffect(() => {
    if (live.status === "offline" && previousStatus.current !== "offline") toast.info(t("sync.localSaved"));
    previousStatus.current = live.status;
  }, [live.status, toast]);
  const encounters = Object.values(live.records).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const encounterId = query.get("encounter");
  const current = encounterId ? live.records[encounterId] : encounters[0];

  function select(id: string) {
    setQuery(previous => {
      const next = new URLSearchParams(previous);
      next.set("campaign", campaignId);
      if (id) next.set("encounter", id);
      else next.delete("encounter");
      return next;
    }, { replace: true });
  }

  return <>
    <details className="combat-setup" open={current?.round ? undefined : true}>
      <summary>{t("combat.encounter")}</summary>
      <div className="combat-row">
        <label>{t("combat.encounter")}
          <select value={current?.id ?? ""} onChange={event => select(event.target.value)}>
            <option value="">{t("combat.pickEncounter")}</option>
            {encounters.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>
        <form className="combat-row" onSubmit={event => {
          event.preventDefault();
          if (!name.trim()) return;
          const row = { ...freshRecord(), campaignId, name: name.trim(), combatants: [],
            round: 0, activeId: null, acted: [], finished: false };
          void live.update(row, true).catch(() => {});
          select(row.id);
          setName("");
        }}>
          <label>{t("combat.name")}
            <input required maxLength={120} value={name} onChange={event => setName(event.target.value)} />
          </label>
          <Button type="submit">{t("combat.create")}</Button>
        </form>
        <Button onClick={() => setRevision(value => value + 1)}>{t("combat.reload")}</Button>
      </div>
    </details>
    {live.pending > 0 && <Badge tone="warning">{t(live.pending === 1 ? "sync.pendingOne" : "sync.pending").replace("{count}", String(live.pending))}</Badge>}
    {live.status === "saving" && <span role="status">{t("combat.saving")}</span>}
    {live.status === "error" && <p role="alert">{t("sync.localError")}</p>}
    {!current && result?.error && live.status !== "error" && <p role="status">{t("combat.failed")}</p>}
    {!current && !result && <p role="status">{t("combat.loading")}</p>}
    {current && <EncounterPanel key={current.id} encounter={current}
      latest={() => live.current.current[current.id] ?? current} persist={live.update} />}
  </>;
}

function EncounterPanel({ encounter, latest, persist }: {
  encounter: Encounter;
  latest: () => Encounter;
  persist: (next: Encounter) => Promise<void>;
}) {
  const toast = useToast();
  const [confirmDialog, confirm] = useConfirm();
  const [amount, setAmount] = useState("1");
  const [targetIds, setTargets] = useState<string[]>([]);
  const targets = targetIds.filter(id => encounter.combatants.some(row => row.id === id && row.kind !== "lair"));
  const [half, setHalf] = useState(false);
  const [partyEntry, setPartyEntry] = useState(false);
  const saved = useSavedCampaign(encounter.campaignId);
  const partyRequest = useRequest<Entity[]>(entitiesPath(encounter.campaignId), 0, true);
  const party = (partyRequest?.data ?? Object.values(saved?.records ?? {}).filter(item => item.table === "entities")
    .map(item => item.record as unknown as Entity)).filter((row): row is EntityOf<"pc"> => row.type === "pc" && row.deletedAt === null && row.data.active);
  const [name, setName] = useState("");
  const [initiative, setInitiative] = useState("0");
  const [hp, setHp] = useState("");
  const [ref, setRef] = useState<string>();
  const [quantity, setQuantity] = useState(1);
  const [stats, setStats] = useState<Pick<Combatant, "dexMod" | "xp" | "ac" | "legendary">>({});
  const press = useRef<{ timer: number; x: number; y: number; fired: boolean }>();
  const roster = useRef<HTMLOListElement>(null);
  const [selection, setSelection] = useState<string>();
  const [announcement, setAnnouncement] = useState("");
  const undo = useRef<Encounter[]>([]);
  const [undoCount, setUndoCount] = useState(0);
  const lastToast = useRef<number>();
  const ordered = initiativeOrder(encounter.combatants);
  const active = ordered.find(row => row.id === encounter.activeId);
  const running = encounter.round > 0 && !encounter.finished;
  const upcoming = running && ordered.length ? nextTurn(encounter).activeId : null;
  const next = ordered.find(row => row.id === upcoming);
  const selected = ordered.find(row => row.id === selection) ?? active ?? ordered[0];

  useEffect(() => {
    roster.current?.querySelector('[aria-current="step"]')?.scrollIntoView?.({ block: "nearest" });
  }, [encounter.activeId]);

  function restore() {
    const snapshot = undo.current.pop();
    if (!snapshot) return;
    const before = latest();
    setUndoCount(undo.current.length);
    void persist({ ...snapshot, log: [...(before.log ?? []), { id: freshRecord().id, at: new Date().toISOString(), text: t("combat.restored") }] })
      .catch(() => {});
    setAnnouncement(t("combat.restored"));
  }

  async function apply(change: (before: Encounter) => Encounter, message = t("combat.changed"), announce = true) {
    const before = latest();
    const next = change(before);
    if (next === before) return false;
    undo.current = [...undo.current.slice(-9), before];
    setUndoCount(undo.current.length);
    setAnnouncement(announce ? message : "");
    if (lastToast.current) toast.dismiss(lastToast.current);
    lastToast.current = toast.show(message, { duration: 6000, action: { label: t("combat.undo"), onClick: restore } });
    try {
      await persist({ ...next, log: [...(before.log ?? []), { id: freshRecord().id, at: new Date().toISOString(), text: message.slice(0, 2000) }] });
      return true;
    } catch { return false; }
  }

  function advance() {
    const before = latest();
    const advanced = nextTurn(before);
    const expired = before.combatants.flatMap(row => {
      const remaining = advanced.combatants.find(item => item.id === row.id)?.conditions ?? [];
      const names = row.conditions.filter(effect => !remaining.some(item => item.id === effect.id)).map(conditionLabel);
      return names.length ? [row.name + " · " + names.join(", ")] : [];
    });
    const round = t("combat.round") + " " + advanced.round;
    void apply(nextTurn, expired.length ? t("combat.expired") + " " + expired.join(", ") : round, expired.length > 0);
    setSelection(undefined);
  }

  function reorder(from: number, to: number) {
    const row = ordered[from];
    const target = ordered[to];
    if (!row || !target || isDefeated(row) !== isDefeated(target) || row.kind === "lair" || target.kind === "lair") return;
    const reorderRows = () => apply(before => {
      const current = initiativeOrder(before.combatants);
      const start = current.findIndex(item => item.id === row.id);
      const end = current.findIndex(item => item.id === target.id);
      if (start < 0 || end < 0) return before;
      return { ...before, combatants: arrayMove(current, start, end).map((item, order) => ({
        ...item, order, initiative: item.id === row.id ? target.initiative : item.initiative,
      })) };
    });
    if (row.initiative === target.initiative) void reorderRows();
    else void confirm({ title: t("combat.changeScore").replace("{score}", String(target.initiative)) })
      .then(ok => { if (ok) void reorderRows(); });
  }

  const sortable = useSortable({ items: ordered, getKey: row => row.id, getLabel: row => row.name,
    onReorder: reorder, disabled: encounter.finished });

  function toggleTarget(id: string) {
    setTargets(rows => rows.includes(id) ? rows.filter(entry => entry !== id) : [...rows, id]);
  }

  function changeHp(ids: string[], delta: number) {
    const names = latest().combatants.filter(row => ids.includes(row.id)).map(row => row.name).join(", ");
    return apply(before => applyHp(before, ids, delta),
      names + " ? " + (delta < 0 ? "−" : "+") + Math.abs(delta) + " " + t("combat.hp"));
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    const maxHp = Number(hp);
    const combatant: Combatant = {
      id: freshRecord().id, name, initiative: Number(initiative), hp: maxHp, maxHp, ref, conditions: [], ...stats,
      ...(ref && { kind: "monster" as const }),
    };
    if (await apply(before => Array.from({ length: Math.min(quantity, 100 - before.combatants.length) }, (_, index) => ({
      ...combatant, id: index === 0 ? combatant.id : freshRecord().id,
      name: quantity === 1 ? name : name.slice(0, 114) + " " + (index + 1),
    })).reduce(addCombatant, before))) {
      setName("");
      setRef(undefined);
      setStats({});
      setQuantity(1);
      setHp("");
      setInitiative("0");
    }
  }

  const addForm = !encounter.finished && <div className="combat-add">
    <CreaturePicker disabled={encounter.finished} select={creature => {
      setName(creature.name);
      setHp(creature.hp === undefined ? "" : String(creature.hp));
      setRef(creature.ref);
      setStats(creature.stats);
    }} />
    <form className="combat-row" onSubmit={add}>
      <label>{t("combat.manual")}
        <input required maxLength={120} value={name} onChange={event => setName(event.target.value)} />
      </label>
      <label>{t("combat.initiative")}
        <input required type="number" min={-999} max={999} value={initiative} onChange={event => setInitiative(event.target.value)} />
      </label>
      <label>{t("combat.maxHp")}
        <input required type="number" min={0} max={999999} value={hp} onChange={event => setHp(event.target.value)} />
      </label>
      <label>{t("combat.quantity")}
        <input type="number" min={1} max={Math.max(1, 100 - ordered.length)} required value={quantity}
          onChange={event => setQuantity(event.target.valueAsNumber || 1)} />
      </label>
      <Button type="submit" disabled={ordered.length >= 100}>{t("combat.add")}</Button>
    </form>
    {ref && <div className="combat-row">
      <Link to={"/table/reference?" + new URLSearchParams({ ref })}>{t("combat.referenceLink")}</Link>
      <button type="button" onClick={() => { setRef(undefined); setStats({}); }}>{t("combat.clearReference")}</button>
    </div>}
  </div>;

  function editRow(id: string, change: (row: Combatant, state: Encounter) => Combatant) {
    return apply(before => ({
      ...before, combatants: before.combatants.map(row => row.id === id ? change(row, before) : row),
    }));
  }

  function addParty() {
    void apply(before => party.filter(pc => !before.combatants.some(row => row.id === pc.id))
      .slice(0, 100 - before.combatants.length).reduce((state, pc) => addCombatant(state, {
        id: pc.id, name: pc.name, kind: "pc", initiative: 0, hp: pc.data.maxHp ?? 0,
        maxHp: pc.data.maxHp ?? 0, ac: pc.data.ac, conditions: [],
      }), before));
    setPartyEntry(true);
  }

  const inspector = selected && <CombatantCard key={selected.id} row={selected} active={selected.id === active?.id}
    editable={!encounter.finished} running={running} update={change => editRow(selected.id, change)}
    remove={() => void apply(before => removeCombatant(before, selected.id))} />;

  return <fieldset className="combat-panel" aria-label={encounter.name}>
    {confirmDialog}
    <header className={running ? "combat-toolbar" : "combat-cover"}>
      {running ? <>
        <div className="combat-turns" role="status">
          <div className="combat-round"><span className="combat-eyebrow">{t("combat.round")}</span> <strong>{encounter.round}</strong></div>
          <div className="combat-turn combat-turn-active">
            {active && <CombatPortrait row={active} />}
            <div><p className="combat-eyebrow">{t("combat.active")}</p><strong>{active?.name ?? "â€”"}</strong></div>
          </div>
          <div className="combat-turn">
            {next && <CombatPortrait row={next} />}
            <div><p className="combat-eyebrow">{t("combat.upNext")}</p><strong>{next?.name ?? "â€”"}</strong></div>
          </div>
        </div>
        <button className="combat-next" type="button" disabled={!ordered.some(row => !isDefeated(row))}
          onClick={() => void advance()}>{t("combat.next")} <span aria-hidden="true">â†’</span></button>
      </> : <div>
        <p className="combat-eyebrow">{t(encounter.finished ? "combat.finished" : "combat.preparation")}</p>
        <h2>{encounter.name}</h2>
        {!encounter.finished && <>
          <p>{t("combat.ready")}</p>
          <button className="combat-next" type="button" disabled={!ordered.some(row => !isDefeated(row))}
            onClick={() => void advance()}>{t("combat.start")} <span aria-hidden="true">â†’</span></button>
        </>}
      </div>}
      <div className="combat-feedback">
        <p role="status">{announcement}</p>
      </div>
    </header>
    <div className="combat-section-title">
      <h2>{t(running ? "combat.initiative" : "combat.roster")}</h2>
      <div className="combat-row">
        {undoCount > 0 && <Button onClick={restore}>{t("combat.undo")}</Button>}
        {!encounter.finished && <Button variant="danger" onClick={() =>
          void apply(before => ({ ...before, finished: true, activeId: null, acted: [] }), t("combat.finished"))
        }>{t("combat.finish")}</Button>}
      </div>
    </div>
    {!encounter.finished && <div className="combat-row">
      <Button disabled={!party.length || ordered.length >= 100} onClick={addParty}>{t("combat.addParty")}</Button>
      <Button disabled={!ordered.some(row => row.kind === "pc")} onClick={() => setPartyEntry(true)}>{t("combat.partyInitiative")}</Button>
      <Button onClick={() => void apply(before => ({ ...before, combatants: before.combatants.map(row =>
        row.kind === "pc" || row.kind === "lair" ? row : { ...row, initiative: rollInitiative(row.dexMod) }) }))}>
        {t("combat.rollInitiative")}
      </Button>
      <Button disabled={ordered.length >= 100 || ordered.some(row => row.kind === "lair")}
        onClick={() => void apply(before => addCombatant(before, {
          id: freshRecord().id, name: t("combat.lair"), kind: "lair", initiative: 20, hp: 0, maxHp: 0, conditions: [],
        }))}>{t("combat.addLair")}</Button>
    </div>}
    {partyEntry && <CombatSheet title={t("combat.partyInitiative")} close={() => setPartyEntry(false)}>
      {ordered.filter(row => row.kind === "pc").map(row => <CombatInitiative key={row.id} row={row}
        update={updated => editRow(row.id, current => ({ ...current, initiative: updated.initiative }))} />)}
    </CombatSheet>}
    {!running && addForm}
    {!ordered.length && !encounter.finished && <EmptyState title={t("combat.noCombatants")} />}
    <div className={running ? "combat-desk" : "combat-desk combat-preparation"}>
      <ol ref={roster} className={running ? "combat-roster combat-order" : "combat-roster combat-plantel"} aria-label={t("combat.roster")}>
        {ordered.map((row, index) => {
          const sortableItem = sortable.itemProps(row, index);
          return <li key={row.id} {...sortableItem} className={sortableItem.className + (isDefeated(row) ? " combat-defeated" : "")}
            data-kind={row.kind ?? "monster"} aria-current={row.id === encounter.activeId ? "step" : undefined}>
            <div className="combat-fighter-controls">
              {!encounter.finished && <DragHandle {...sortable.handleProps(row, index)} />}
              {!encounter.finished && row.kind !== "lair" && <IconButton icon={targets.includes(row.id) ? "success" : "plus"}
                label={t("combat.target") + " " + row.name} aria-pressed={targets.includes(row.id)} onClick={() => toggleTarget(row.id)} />}
              {!encounter.finished && row.kind !== "lair" && <CombatInitiative compact row={row}
                update={updated => editRow(row.id, current => ({ ...current, initiative: updated.initiative }))} />}
              <button type="button" className="combat-fighter" aria-pressed={row.id === selected?.id}
                onPointerDown={event => {
                  press.current = { x: event.clientX, y: event.clientY, fired: false, timer: window.setTimeout(() => {
                    if (press.current) press.current.fired = true;
                    if (!encounter.finished && row.kind !== "lair") toggleTarget(row.id);
                  }, 450) };
                }}
                onPointerMove={event => {
                  if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 10) {
                    window.clearTimeout(press.current.timer);
                  }
                }}
                onPointerUp={() => window.clearTimeout(press.current?.timer)}
                onPointerCancel={() => window.clearTimeout(press.current?.timer)}
                onClick={event => {
                  const held = event.detail > 0 && press.current?.fired;
                  press.current = undefined;
                  if (!held) setSelection(row.id);
                }}>
                {encounter.finished || row.kind === "lair" ? <span className="combat-score">{row.initiative}</span> : null}
                <CombatPortrait row={row} />
                <span className="combat-fighter-name">
                  <strong>{row.name}</strong>
                  {isDefeated(row) && <small>{t("combat.defeated")}</small>}
                  {row.kind === "pc" && row.hp === 0 && row.maxHp > 0 && !isDefeated(row) &&
                    <small>{t((row.deathSaves?.successes ?? 0) === 3 ? "combat.stable" : "combat.dying")}</small>}
                  {row.conditions.map(effect => <span className="combat-condition-marker" key={effect.id}>
                    <Icon name={conditionIcon(effect)} />{conditionLabel(effect)}
                  </span>)}
                </span>
                {row.kind !== "lair" && <CombatHp row={row} />}
              </button>
              {!encounter.finished && isDefeated(row) && <Button onClick={() =>
                void editRow(row.id, current => ({ ...current, defeated: false, hp: Math.min(1, current.maxHp),
                  deathSaves: { successes: 0, failures: 0 } }))}>{t("combat.restore")}</Button>}
            </div>
          </li>;
        })}
      </ol>
      {sortable.status}
      {inspector}
    </div>
    {selected && !encounter.finished && selected.kind !== "lair" && <CombatActions
      selected={selected} targetCount={targets.length} amount={amount} setAmount={setAmount} half={half} setHalf={setHalf}
      changeHp={delta => void changeHp(targets.length ? targets : [selected.id], delta)}
      clear={() => setTargets([])}
      update={change => void apply(before => ({
        ...before, combatants: before.combatants.map(row =>
          (targets.length ? targets.includes(row.id) : row.id === selected.id) ? change(row, before) : row),
      }))} />}
    {encounter.finished && <CombatSummary encounter={encounter} />}
    {!!encounter.log?.length && <details>
      <summary>{t("combat.log")}</summary>
      <ol>{encounter.log.map((entry, index) => <li key={index}><time dateTime={entry.at}>{formatLogTime(entry.at)}</time> {entry.text}</li>)}</ol>
    </details>}
    {running && <details className="combat-manage-roster">
      <summary>{t("combat.add")}</summary>
      {addForm}
    </details>}
  </fieldset>;
}
