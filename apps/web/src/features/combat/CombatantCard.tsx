import { useState, type FormEvent } from "react";
import { t } from "../../core/i18n.js";
import { freshRecord } from "../map/requests.js";
import { CombatReference } from "./CombatReference.js";
import { adjustHp, type Combatant } from "./model.js";

export function CombatPortrait({ row }: { row: Combatant }) {
  const initials = row.name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("");
  return <span className="combat-portrait" aria-hidden="true">{initials}</span>;
}

export function CombatHp({ row }: { row: Combatant }) {
  const percentage = row.maxHp > 0 ? 100 * row.hp / row.maxHp : 0;
  return <span className="combat-hp">
    <span>{t("combat.hp")} {row.hp} / {row.maxHp}</span>
    <span className="combat-hp-track" aria-hidden="true">
      <span className={percentage <= 25 ? "combat-hp-low" : undefined} style={{ width: percentage + "%" }} />
    </span>
  </span>;
}

export function CombatantCard({ row, active, editable, running, update, remove }: {
  row: Combatant;
  active: boolean;
  editable: boolean;
  running: boolean;
  update: (row: Combatant) => Promise<boolean>;
  remove: () => void;
}) {
  const [amount, setAmount] = useState("1");
  const [condition, setCondition] = useState("");
  const [turns, setTurns] = useState("");
  const [showReference, setShowReference] = useState(false);

  function changeHp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const delta = Number(amount) * (submitter?.getAttribute("value") === "heal" ? 1 : -1);
    void update(adjustHp(row, delta));
  }

  async function addCondition(event: FormEvent) {
    event.preventDefault();
    if (!condition.trim()) return;
    if (await update({
      ...row,
      conditions: [...row.conditions, {
        id: freshRecord().id, name: condition.trim(), turns: turns ? Number(turns) : null,
      }],
    })) {
      setCondition("");
      setTurns("");
    }
  }

  return <section className="combat-card" aria-labelledby="combat-inspector-title">
    <header className="combat-profile">
      <CombatPortrait row={row} />
      <div>
        <p className="combat-eyebrow">{t(active ? "combat.active" : "combat.selected")}</p>
        <h2 id="combat-inspector-title">{row.name}</h2>
        <CombatHp row={row} />
      </div>
    </header>
    <div className="combat-card-body">
      {row.hp === 0 && <p className="combat-warning">{t("combat.zeroHp")}</p>}
      {editable && <form className="combat-row" onSubmit={changeHp}>
        <label>{t("combat.amount")}
          <input type="number" min={1} max={999999} required value={amount} onChange={event => setAmount(event.target.value)} />
        </label>
        <button value="damage" disabled={row.hp === 0}>{t("combat.damage")}</button>
        <button value="heal" disabled={row.hp === row.maxHp}>{t("combat.heal")}</button>
      </form>}
      {row.conditions.length > 0 && <ul className="combat-conditions" aria-label={t("combat.conditions")}>
        {row.conditions.map(effect => <li className="combat-row" key={effect.id}>
          <span>{effect.name}</span>
          {effect.turns !== null && <small>{t("combat.turns")} {effect.turns}</small>}
          {editable && <button type="button" aria-label={t("combat.remove") + " " + effect.name}
            onClick={() => void update({ ...row, conditions: row.conditions.filter(entry => entry.id !== effect.id) })}>
            {t("combat.remove")}
          </button>}
        </li>)}
      </ul>}
      {editable && <form className="combat-row" onSubmit={addCondition}>
        <label>{t("combat.condition")}
          <input value={condition} required maxLength={120} onChange={event => setCondition(event.target.value)} />
        </label>
        <label>{t("combat.duration")}
          <input type="number" min={1} max={999999} value={turns} onChange={event => setTurns(event.target.value)} />
        </label>
        <button disabled={row.conditions.length >= 30}>{t("combat.addCondition")}</button>
        <small className="combat-form-hint">{t("combat.durationHint")}</small>
      </form>}
      {row.ref && <details onToggle={event => setShowReference(event.currentTarget.open)}>
        <summary>{t("combat.referenceLink")}</summary>
        {showReference && <CombatReference refId={row.ref} />}
      </details>}
      {editable && <details>
        <summary>{t("combat.editCombatant")}</summary>
        {running && <CombatInitiative row={row} update={update} />}
        <button type="button" onClick={remove}>{t("combat.removeCombatant")}</button>
      </details>}
    </div>
  </section>;
}

export function CombatInitiative({ row, update }: { row: Combatant; update: (row: Combatant) => Promise<boolean> }) {
  const [draft, setDraft] = useState<{ value: string; initial: number }>();
  const value = draft?.initial === row.initiative ? draft.value : String(row.initiative);
  return <form className="combat-row combat-initiative-form" onSubmit={async event => {
    event.preventDefault();
    if (await update({ ...row, initiative: Number(value) })) setDraft(undefined);
  }}>
    <label>{t("combat.initiative")}
      <input type="number" min={-999} max={999} required value={value}
        aria-label={t("combat.initiative") + " · " + row.name}
        onChange={event => setDraft({ value: event.target.value, initial: row.initiative })} />
    </label>
    <button disabled={value === "" || Number(value) === row.initiative}>{t("combat.saveInitiative")}</button>
  </form>;
}