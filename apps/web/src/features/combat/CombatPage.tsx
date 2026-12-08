import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ROUTES, type Campaign } from "@dmsp/shared";
import { ApiRequestError } from "../../core/api.js";
import { t } from "../../core/i18n.js";
import { freshRecord } from "../map/requests.js";
import { campaignKey, save, sortedByName, useRequest } from "../world/requests.js";
import { CombatantCard } from "./CombatantCard.js";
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
    <h1>{t("nav.combat")}</h1>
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
    {busy && <p role="status">{t("combat.saving")}</p>}
    {(error || result?.error) && <p role="alert">{error || t("combat.failed")}</p>}
    {current && <EncounterPanel key={current.id} encounter={current} disabled={busy || stale}
      persist={next => persist(next, current.id)} />}
  </>;
}

function EncounterPanel({ encounter, disabled, persist }: {
  encounter: Encounter;
  disabled: boolean;
  persist: (next: Encounter) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [initiative, setInitiative] = useState("0");
  const [hp, setHp] = useState("");
  const [ref, setRef] = useState<string>();
  const ordered = initiativeOrder(encounter.combatants);
  const active = ordered.find(row => row.id === encounter.activeId);

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    const maxHp = Number(hp);
    const combatant: Combatant = {
      id: freshRecord().id, name, initiative: Number(initiative), hp: maxHp, maxHp, ref, conditions: [],
    };
    if (await persist(addCombatant(encounter, combatant))) {
      setName("");
      setRef(undefined);
      setHp("");
      setInitiative("0");
    }
  }

  return <fieldset className="combat-panel" disabled={disabled}>
    <legend>{encounter.name}</legend>
    <div className="combat-toolbar combat-row">
      <div role="status">
        {encounter.finished ? t("combat.finished") : encounter.round ? t("combat.round") + " " + encounter.round : t("combat.ready")}
        {active && <strong> · {t("combat.active")} {active.name}</strong>}
      </div>
      {!encounter.finished && <>
        <button className="combat-next" type="button" disabled={!ordered.length}
          onClick={() => void persist(nextTurn(encounter))}>{t(encounter.round ? "combat.next" : "combat.start")}</button>
        <button type="button" onClick={() => {
          if (window.confirm(t("combat.confirmFinish"))) {
            void persist({ ...encounter, finished: true, activeId: null, acted: [] });
          }
        }}>{t("combat.finish")}</button>
      </>}
    </div>
    {!encounter.finished && <div className="combat-add">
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
      <CreaturePicker disabled={disabled} select={creature => {
        setName(creature.name);
        setHp(creature.hp === undefined ? "" : String(creature.hp));
        setRef(creature.ref);
      }} />
    </div>}
    {!ordered.length && !encounter.finished && <p>{t("combat.noCombatants")}</p>}
    <ol className="combat-roster">
      {ordered.map(row => <CombatantCard key={row.id} row={row} active={row.id === encounter.activeId}
        acted={encounter.acted.includes(row.id)} editable={!encounter.finished}
        update={updated => persist({ ...encounter, combatants: encounter.combatants.map(entry => entry.id === row.id ? updated : entry) })}
        remove={() => {
          if (window.confirm(t("combat.confirmRemove"))) void persist(removeCombatant(encounter, row.id));
        }} />)}
    </ol>
  </fieldset>;
}
