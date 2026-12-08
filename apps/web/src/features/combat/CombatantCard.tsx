import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { t } from "../../core/i18n.js";
import { freshRecord } from "../map/requests.js";
import { adjustHp, type Combatant } from "./model.js";

export function CombatantCard({ row, active, acted, editable, update, remove }: {
  row: Combatant;
  active: boolean;
  acted: boolean;
  editable: boolean;
  update: (row: Combatant) => Promise<boolean>;
  remove: () => void;
}) {
  const [amount, setAmount] = useState("1");
  const [condition, setCondition] = useState("");
  const [turns, setTurns] = useState("");
  const [initiative, setInitiative] = useState(String(row.initiative));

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

  return <li className="combat-card" aria-current={active ? "step" : undefined}>
    <header className="combat-row">
      <h3>{row.name}</h3>
      <strong>{t("combat.hp")} {row.hp} / {row.maxHp}</strong>
      <span>{t("combat.initiative")} {row.initiative}</span>
      {active && <strong>{t("combat.active")}</strong>}
      {acted && <span>{t("combat.acted")}</span>}
      {row.ref && <Link to={"/table/reference?" + new URLSearchParams({ ref: row.ref })}>{t("combat.referenceLink")}</Link>}
    </header>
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
        {effect.turns !== null && <span>{t("combat.turns")} {effect.turns}</span>}
        {editable && <button type="button" aria-label={t("combat.remove") + " " + effect.name}
          onClick={() => void update({ ...row, conditions: row.conditions.filter(entry => entry.id !== effect.id) })}>
          {t("combat.remove")}
        </button>}
      </li>)}
    </ul>}
    {editable && <details>
      <summary>{t("combat.editCombatant")}</summary>
      <form className="combat-row" onSubmit={event => {
        event.preventDefault();
        void update({ ...row, initiative: Number(initiative) });
      }}>
        <label>{t("combat.initiative")}
          <input type="number" min={-999} max={999} required value={initiative} onChange={event => setInitiative(event.target.value)} />
        </label>
        <button disabled={Number(initiative) === row.initiative}>{t("combat.saveInitiative")}</button>
        <button type="button" onClick={remove}>{t("combat.removeCombatant")}</button>
      </form>
      <form className="combat-row" onSubmit={addCondition}>
        <label>{t("combat.condition")}
          <input value={condition} required maxLength={120} onChange={event => setCondition(event.target.value)} />
        </label>
        <label>{t("combat.duration")}
          <input type="number" min={1} max={999999} value={turns} onChange={event => setTurns(event.target.value)} />
        </label>
        <button disabled={row.conditions.length >= 30}>{t("combat.addCondition")}</button>
        <small>{t("combat.durationHint")}</small>
      </form>
    </details>}
  </li>;
}
