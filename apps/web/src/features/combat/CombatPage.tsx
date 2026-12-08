import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ROUTES, type Campaign } from "@dmsp/shared";
import { ApiRequestError } from "../../core/api.js";
import { t } from "../../core/i18n.js";
import { freshRecord } from "../map/requests.js";
import { campaignKey, save, sortedByName, useRequest } from "../world/requests.js";
import { CombatantCard, CombatHp, CombatInitiative, CombatPortrait } from "./CombatantCard.js";
import { CreaturePicker } from "./CreaturePicker.js";
import { addCombatant, initiativeOrder, nextTurn, removeCombatant, type Combatant, type Encounter } from "./model.js";
import "./combat.css";

export default function CombatPage() {
  const [query, setQuery] = useSearchParams();
  const result = useRequest<Campaign[]>(ROUTES.campaigns, 0, true);
  const campaigns = sortedByName(result?.data ?? []);
  const campaignId = query.get("campaign") ?? localStorage.getItem(campaignKey);
  const selected = campaigns.find(row => row.id === campaignId);
  return <section className="combat">
    <h1 className="combat-title">{t("nav.combat")}</h1>
    {!result && <p role="status">{t("combat.loadingCampaigns")}</p>}
    {result?.error && <p role="alert">{t("combat.failed")}</p>}
    {result?.data && <label>{t("combat.campaign")}
      <select value={selected?.id ?? ""} onChange={event => {
        const id = event.target.value;
        localStorage.setItem(campaignKey, id);
        setQuery(id ? { campaign: id } : {});
      }}>
        <option value="">{t("combat.pickCampaign")}</option>
        {campaigns.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select>
    </label>}
    {selected && <CampaignCombat key={selected.id} campaignId={selected.id} />}
  </section>;
}

function CampaignCombat({ campaignId }: { campaignId: string }) {
  const [query, setQuery] = useSearchParams();
  const path = ROUTES.combats.replace(":campaignId", campaignId);
  const [revision, setRevision] = useState(0);
  const result = useRequest<Encounter[]>(path, revision, true);
  const [saved, setSaved] = useState<Record<string, Encounter>>({});
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const encounters = [...(result?.data?.filter(row => !saved[row.id]) ?? []), ...Object.values(saved)]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const encounterId = query.get("encounter");
  const current = encounterId ? encounters.find(row => row.id === encounterId) : encounters[0];

  function select(id: string) {
    setQuery({ campaign: campaignId, encounter: id }, { replace: true });
    setError("");
    setStale(false);
  }

  async function persist(payload: object, id?: string) {
    if (saving.current || stale) return false;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const row = await save<Encounter>(id ? path + "/" + id : path, payload, Boolean(id));
      if (!mounted.current) return false;
      setSaved(previous => ({ ...previous, [row.id]: row }));
      if (!id) {
        select(row.id);
        setName("");
      }
      return true;
    } catch (reason) {
      const conflict = reason instanceof ApiRequestError && reason.code === "version_conflict";
      setStale(conflict);
      setError(t(conflict ? "combat.conflict" : "combat.failed"));
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function reload() {
    setSaved({});
    setError("");
    setStale(false);
    setRevision(value => value + 1);
  }

  return <>
    <div className="combat-row">
      <label>{t("combat.encounter")}
        <select value={current?.id ?? ""} disabled={busy || !result?.data} onChange={event => select(event.target.value)}>
          <option value="">{t("combat.pickEncounter")}</option>
          {encounters.map(row => <option key={row.id} value={row.id}>{row.name}{row.finished ? " · " + t("combat.finished") : ""}</option>)}
        </select>
      </label>
      <form className="combat-row" onSubmit={event => {
        event.preventDefault();
        if (name.trim()) void persist({ id: freshRecord().id, name });
      }}>
        <label>{t("combat.name")}
          <input required maxLength={120} value={name} onChange={event => setName(event.target.value)} />
        </label>
        <button disabled={busy || stale || !result?.data}>{t("combat.create")}</button>
      </form>
      <button type="button" disabled={busy} onClick={reload}>{t("combat.reload")}</button>
    </div>
    {!result && <p role="status">{t("combat.loading")}</p>}
    {(!current && (error || result?.error)) && <p role="alert">{error || t("combat.failed")}</p>}
    {current && <EncounterPanel key={current.id} encounter={current} disabled={busy || stale} busy={busy} error={error}
      persist={next => persist(next, current.id)} />}
  </>;
}

function EncounterPanel({ encounter, disabled, busy, error, persist }: {
  encounter: Encounter;
  disabled: boolean;
  busy: boolean;
  error: string;
  persist: (next: Encounter) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [initiative, setInitiative] = useState("0");
  const [hp, setHp] = useState("");
  const [ref, setRef] = useState<string>();
  const roster = useRef<HTMLOListElement>(null);
  const [selection, setSelection] = useState<string>();
  const [announcement, setAnnouncement] = useState("");
  const [undo, setUndo] = useState<{ snapshot: Encounter; version: number }>();
  const ordered = initiativeOrder(encounter.combatants);
  const active = ordered.find(row => row.id === encounter.activeId);
  const running = encounter.round > 0 && !encounter.finished;
  const upcoming = running && ordered.length ? nextTurn(encounter).activeId : null;
  const next = ordered.find(row => row.id === upcoming);
  const selected = ordered.find(row => row.id === selection) ?? active ?? ordered[0];

  useEffect(() => {
    const list = roster.current;
    const current = list?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!list || !current) return;
    const bounds = list.getBoundingClientRect();
    const item = current.getBoundingClientRect();
    if (item.top < bounds.top || item.bottom > bounds.bottom) {
      list.scrollTop += item.top - bounds.top - 3;
    }
  }, [encounter.activeId]);

  async function apply(next: Encounter, message = "") {
    if (!await persist(next)) return false;
    setUndo({ snapshot: encounter, version: encounter.version + 1 });
    setAnnouncement(message);
    return true;
  }

  async function restore() {
    if (!undo || undo.version !== encounter.version) return;
    if (await persist({ ...undo.snapshot, version: encounter.version })) {
      setUndo(undefined);
      setSelection(undefined);
      setAnnouncement(t("combat.restored"));
    }
  }

  async function advance() {
    const advanced = nextTurn(encounter);
    const remaining = advanced.combatants.find(row => row.id === active?.id)?.conditions ?? [];
    const expired = active?.conditions.filter(effect => !remaining.some(row => row.id === effect.id)) ?? [];
    const message = expired.length ? t("combat.expired") + " " + active?.name + " · " +
      expired.map(effect => effect.name).join(", ") : "";
    if (await apply(advanced, message)) setSelection(undefined);
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    const maxHp = Number(hp);
    const combatant: Combatant = {
      id: freshRecord().id, name, initiative: Number(initiative), hp: maxHp, maxHp, ref, conditions: [],
    };
    if (await apply(addCombatant(encounter, combatant))) {
      setName("");
      setRef(undefined);
      setHp("");
      setInitiative("0");
    }
  }

  const addForm = !encounter.finished && <div className="combat-add">
    <CreaturePicker disabled={disabled} select={creature => {
      setName(creature.name);
      setHp(creature.hp === undefined ? "" : String(creature.hp));
      setRef(creature.ref);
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
      <button disabled={ordered.length >= 100}>{t("combat.add")}</button>
    </form>
    {ref && <div className="combat-row">
      <Link to={"/table/reference?" + new URLSearchParams({ ref })}>{t("combat.referenceLink")}</Link>
      <button type="button" onClick={() => setRef(undefined)}>{t("combat.clearReference")}</button>
    </div>}
  </div>;

  function update(row: Combatant, updated: Combatant) {
    return apply({
      ...encounter, combatants: encounter.combatants.map(entry => entry.id === row.id ? updated : entry),
    }, updated.hp !== row.hp
      ? updated.name + " · " + t("combat.hp") + " " + updated.hp + " / " + updated.maxHp
      : "");
  }

  const inspector = selected && <CombatantCard key={selected.id} row={selected} active={selected.id === active?.id}
    editable={!encounter.finished} running={running} update={updated => update(selected, updated)}
    remove={() => {
      if (window.confirm(t("combat.confirmRemove"))) void apply(removeCombatant(encounter, selected.id));
    }} />;

  return <fieldset className="combat-panel" aria-label={encounter.name} disabled={disabled}>
    <header className={running ? "combat-toolbar" : "combat-cover"}>
      {running ? <>
        <div className="combat-turns" role="status">
          <div className="combat-round"><span className="combat-eyebrow">{t("combat.round")}</span> <strong>{encounter.round}</strong></div>
          <div className="combat-turn combat-turn-active">
            {active && <CombatPortrait row={active} />}
            <div><p className="combat-eyebrow">{t("combat.active")}</p><strong>{active?.name ?? "—"}</strong></div>
          </div>
          <div className="combat-turn">
            {next && <CombatPortrait row={next} />}
            <div><p className="combat-eyebrow">{t("combat.upNext")}</p><strong>{next?.name ?? "—"}</strong></div>
          </div>
        </div>
        <button className="combat-next" type="button" disabled={!ordered.length}
          onClick={() => void advance()}>{t("combat.next")} <span aria-hidden="true">→</span></button>
      </> : <div>
        <p className="combat-eyebrow">{t(encounter.finished ? "combat.finished" : "combat.preparation")}</p>
        <h2>{encounter.name}</h2>
        {!encounter.finished && <>
          <p>{t("combat.ready")}</p>
          <button className="combat-next" type="button" disabled={!ordered.length}
            onClick={() => void advance()}>{t("combat.start")} <span aria-hidden="true">→</span></button>
        </>}
      </div>}
      <div className="combat-feedback">
        <p role="status">{busy ? t("combat.saving") : announcement}</p>
        {error && <p role="alert">{error}</p>}
      </div>
    </header>
    <div className="combat-section-title">
      <div>
        {running && <p className="combat-eyebrow">{encounter.name}</p>}
        <h2>{t(running ? "combat.initiative" : "combat.roster")}</h2>
      </div>
      <div className="combat-row">
        {undo?.version === encounter.version && <button type="button" onClick={() => void restore()}>{t("combat.undo")}</button>}
        {!encounter.finished && <button type="button" onClick={() => {
          if (window.confirm(t("combat.confirmFinish"))) {
            void apply({ ...encounter, finished: true, activeId: null, acted: [] });
          }
        }}>{t("combat.finish")}</button>}
      </div>
    </div>
    {!running && addForm}
    {!ordered.length && !encounter.finished && <p>{t("combat.noCombatants")}</p>}
    <div className={running ? "combat-desk" : "combat-desk combat-preparation"}>
      <ol ref={roster} className={running ? "combat-roster combat-order" : "combat-roster combat-plantel"} aria-label={t("combat.roster")}>
        {ordered.map(row => <li key={row.id} aria-current={row.id === encounter.activeId ? "step" : undefined}>
          <button type="button" className="combat-fighter" aria-pressed={row.id === selected?.id}
            onClick={() => setSelection(row.id)}>
            <span className="combat-score"><span className="combat-visually-hidden">{t("combat.initiative")} </span>{row.initiative}</span>
            <CombatPortrait row={row} />
            <span className="combat-fighter-name">
              <strong>{row.name}</strong>
              {row.id === active?.id && <small>{t("combat.active")}</small>}
              {encounter.acted.includes(row.id) && <small>{t("combat.acted")}</small>}
              {row.hp === 0 && <small className="combat-warning">{t("combat.zeroHp")}</small>}
              {row.conditions.length > 0 && <small>{row.conditions.map(effect => effect.name).join(", ")}</small>}
            </span>
            <CombatHp row={row} />
          </button>
          {!running && !encounter.finished && <CombatInitiative row={row} update={updated => update(row, updated)} />}
        </li>)}
      </ol>
      {inspector}
    </div>
    {running && <details className="combat-manage-roster">
      <summary>{t("combat.add")}</summary>
      {addForm}
    </details>}
  </fieldset>;
}
