import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "../../core/i18n.js";
import { Button, Chip, IconButton, type IconName } from "../../core/ui/index.js";
import { useDice } from "../reference/dice/index.js";
import { freshRecord } from "../map/requests.js";
import {
  addCondition, conditionExhaustionLevel, exhaustionLevel, needsInitiative, setExhaustion, setHp,
  type Combatant, type Condition, type ConditionDuration, type Encounter,
} from "./model.js";

const conditions = ["prone", "frightened", "grappled", "restrained", "poisoned", "stunned", "incapacitated",
  "paralyzed", "petrified", "blinded", "deafened", "charmed", "invisible", "unconscious", "exhaustion", "surprised"] as const;
const standardConditions = conditions.filter(kind => kind !== "exhaustion" && kind !== "surprised");
type Kind = typeof conditions[number];
const conditionIcons: Record<Kind, IconName> = {
  prone: "chevron-down", frightened: "warning", grappled: "lock", restrained: "lock", poisoned: "skull",
  stunned: "error", incapacitated: "error", paralyzed: "lock", petrified: "mountain", blinded: "eye-off",
  deafened: "warning", charmed: "gem", invisible: "eye-off", unconscious: "moon", exhaustion: "chevron-down",
  surprised: "eye-off",
};

export function conditionIcon(effect: Condition) {
  if (conditionExhaustionLevel(effect) !== undefined) return conditionIcons.exhaustion;
  const kind = conditions.find(key => key === effect.kind);
  return kind ? conditionIcons[kind] : "warning";
}
type RowChange = (row: Combatant, encounter: Encounter) => Combatant;

export const signed = (value: number) => (value < 0 ? "−" + Math.abs(value) : "+" + value);

export function conditionLabel(effect: Condition) {
  const level = conditionExhaustionLevel(effect);
  if (level !== undefined) return t("combat.exhaustionLevel").replace("{level}", String(level));
  const kind = conditions.find(key => key === effect.kind);
  return kind ? t(`combat.condition.${kind}`) : effect.name;
}

/** Tells the table when newcomers to a running round take their first turn. */
export function joinMessage(message: string, before: Encounter, next: Encounter) {
  if (!next.round || next.finished) return message;
  const added = next.combatants.filter(row => !row.waiting && !before.combatants.some(item => item.id === row.id && !item.waiting));
  const late = added.filter(row => next.acted.includes(row.id)).length;
  // Separate initiatives can land on both sides of the current turn: then there is no single answer.
  if (!added.length || (late && late < added.length)) return message;
  return message + ". " + (late
    ? t("combat.actsNext").replace("{round}", String(next.round + 1)) : t("combat.actsNow"));
}

export function CombatSheet({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="ui-dialog anim-dialog combat-sheet" aria-label={title}
    onCancel={event => { event.preventDefault(); close(); }}>
    <header className="combat-section-title"><h2>{title}</h2><IconButton icon="close" label={t("combat.close")} onClick={close} /></header>
    {children}
  </dialog>;
}

/** Digits replace the shown value on the first press, so a kept amount can be overwritten in one tap. */
export function NumberPad({ value, setValue, signed = false, max = 999999, label = t("combat.amount"), belowInput }: {
  value: string; setValue: (value: string) => void; signed?: boolean; max?: number; label?: string; belowInput?: ReactNode;
}) {
  const [replace, setReplace] = useState(true);
  return <div className="combat-numberpad">
    <div className="combat-numberpad-side">
      <input type="number" inputMode="numeric" aria-label={label} min={signed ? -max : 0} max={max} value={value}
        onChange={event => { setValue(event.target.value); setReplace(false); }} />
      {belowInput}
    </div>
    <div className="combat-keypad">
      {["1", "2", "3", "4", "5", "6", "7", "8", "9", signed ? "±" : "C", "0", "⌫"].map(key =>
        <Button key={key} aria-label={key === "⌫" ? t("combat.backspace") : key === "C" ? t("combat.clear") : key}
          onClick={() => {
            const next = key === "C" ? "" : key === "⌫" ? value.slice(0, -1) :
              key === "±" ? (value.startsWith("-") ? value.slice(1) : "-" + value) : replace ? key : value + key;
            if (Math.abs(Number(next)) <= max) setValue(next);
            setReplace(false);
          }}>{key}</Button>)}
    </div>
  </div>;
}

export function CombatActions({ selected, profile, targetNames, hasHpTargets, amount, setAmount, half, setHalf, changeHp, clear, update, preparing }: {
  /** Before round 1, when the DM decides who is surprised. */
  preparing: boolean;
  /** Who the keypad acts on, while that is only the selected creature. */
  profile: ReactNode;
  selected: Combatant; targetNames: string[]; hasHpTargets: boolean; amount: string; setAmount: (value: string) => void;
  half: boolean; setHalf: (value: boolean) => void; changeHp: (delta: number) => void; clear: () => void;
  update: (change: RowChange, message?: string, hpOnly?: boolean) => void;
}) {
  const { history } = useDice();
  const lastRoll = history[0];
  const [sheet, setSheet] = useState<"conditions">();
  const [duration, setDuration] = useState<ConditionDuration>("round");
  const [doubled, setDoubled] = useState(false);
  const [spellDraft, setSpellDraft] = useState("");
  const [pad, setPad] = useState(0);
  const points = Number(amount);
  const invalid = !amount || !Number.isInteger(points) || points < 0 || points > 999999;
  const targetCount = targetNames.length;
  const done = () => setPad(value => value + 1);
  const currentExhaustion = exhaustionLevel(selected.conditions);

  function toggleHalf() {
    const next = !half;
    setHalf(next);
    if (next) setDoubled(false);
  }

  function toggleDouble() {
    const next = !doubled;
    setDoubled(next);
    if (next) setHalf(false);
  }

  function openConditions() {
    const currentSpell = selected.concentration?.spell ?? "";
    setSpellDraft(currentSpell && currentSpell !== t("combat.concentrating") ? currentSpell : "");
    setSheet("conditions");
  }

  function toggleCondition(row: Combatant, encounter: Encounter, kind: Kind): Combatant {
    const existing = row.conditions.find(effect => effect.kind === kind);
    if (existing) return { ...row, conditions: row.conditions.filter(effect => effect !== existing) };
    return addCondition(row, encounter, {
      id: freshRecord().id, name: t(`combat.condition.${kind}`), kind, turns: null,
      // 2014 surprise lasts until the end of the creature's own first turn.
    }, kind === "surprised" ? "source" : duration);
  }

  const effectiveDamage = half ? Math.floor(points / 2) : doubled ? points * 2 : points;
  const usableRoll = lastRoll && Number.isInteger(lastRoll.total) && lastRoll.total >= 0 && lastRoll.total <= 999999 ? lastRoll : undefined;

  return <section className="combat-actions" aria-label={t("combat.actions")}>
    {targetCount ? <header className="combat-actions-target">
      <strong>{t("combat.targetCount").replace("{count}", String(targetCount))}</strong>
      <small>{targetNames.join(", ")}</small>
      <Button variant="ghost" onClick={clear}>{t("combat.clear")}</Button>
    </header> : profile}
    {hasHpTargets && <NumberPad key={pad} value={amount} setValue={setAmount} belowInput={<>
      <div className="combat-quick-chips">
        {([-5, -10, -20, 5] as const).map(delta => (
          <Button key={delta}
            aria-label={t(delta < 0 ? "combat.quickDamage" : "combat.quickHeal").replace("{amount}", String(Math.abs(delta)))}
            onClick={() => { changeHp(delta); done(); }}>
            {delta < 0 ? `−${Math.abs(delta)}` : `+${delta}`}
          </Button>
        ))}
      </div>
      {usableRoll && <Button variant="ghost" icon="dice" className="combat-last-roll"
        onClick={() => { setAmount(String(usableRoll.total)); done(); }}>
        {t("combat.useLastRoll").replace("{total}", String(usableRoll.total))}
      </Button>}
    </>} />}
    {hasHpTargets && <div className="combat-actions-main">
      <Button variant="danger" disabled={invalid} onClick={() => { changeHp(-effectiveDamage); done(); }}>
        {t("combat.damage")}</Button>
      <Button disabled={invalid} onClick={() => { changeHp(points); done(); }}>{t("combat.heal")}</Button>
      <Chip selected={half} onClick={toggleHalf}>{t("combat.half")}</Chip>
      <Chip selected={doubled} onClick={toggleDouble}>{t("combat.double")}</Chip>
    </div>}
    <div className="combat-actions-more">
      {hasHpTargets && <>
        <Button disabled={invalid} onClick={() => { update(row => setHp(row, points), t("combat.setHp") + " " + points, true); done(); }}>{t("combat.setHp")}</Button>
        <Button disabled={invalid} onClick={() => { update(row => ({ ...row, tempHp: points }), t("combat.tempHp") + " " + points, true); done(); }}>{t("combat.tempHp")}</Button>
      </>}
      <Button icon="warning" onClick={openConditions}>{t("combat.conditions")}</Button>
    </div>
    {sheet === "conditions" && <CombatSheet title={t("combat.conditions")} close={() => setSheet(undefined)}>
      <div className="combat-row" role="group" aria-label={t("combat.durationLabel")}>
        {(["round", "source", "manual"] as const).map(key =>
          <Chip key={key} selected={duration === key} onClick={() => setDuration(key)}>{t(`combat.duration.${key}`)}</Chip>)}
      </div>
      <div className="combat-condition-grid">
        {(preparing ? [...standardConditions, "surprised" as const] : standardConditions).map(kind => <Chip key={kind} icon={conditionIcons[kind]}
          selected={!targetCount && selected.conditions.some(effect => effect.kind === kind)}
          onClick={() => update((row, state) => toggleCondition(row, state, kind), t(`combat.condition.${kind}`))}>{t(`combat.condition.${kind}`)}</Chip>)}
      </div>
      <div className="combat-exhaustion-row" role="group" aria-label={t("combat.condition.exhaustion")}>
        <span>{t("combat.condition.exhaustion")}</span>
        <div className="combat-row">
          {[1, 2, 3, 4, 5, 6].map(level => <Chip key={level}
            selected={!targetCount && currentExhaustion === level}
            onClick={() => {
              const next = !targetCount && currentExhaustion === level ? 0 : level;
              const label = (lvl: number) => t("combat.exhaustionLevel").replace("{level}", String(lvl));
              update(row => setExhaustion(row, next, () => freshRecord().id, label),
                next ? label(next) : t("combat.exhaustionClear"));
            }}>{level}</Chip>)}
          {!targetCount && currentExhaustion > 0 && <Button variant="ghost" onClick={() =>
            update(row => setExhaustion(row, 0, () => freshRecord().id, lvl => t("combat.exhaustionLevel").replace("{level}", String(lvl))),
              t("combat.exhaustionClear"))}>
            {t("combat.clear")}
          </Button>}
        </div>
      </div>
      <div className="combat-conc-toggle">
        <Chip icon="flame" selected={!targetCount && !!selected.concentration} onClick={() => {
          const spell = spellDraft.trim() || t("combat.concentrating");
          update(row => ({
            ...row, concentration: row.concentration ? undefined : { spell },
          }), t("combat.concentrating"));
        }}>{t("combat.concentrating")}</Chip>
        <input type="text" maxLength={120} value={spellDraft} placeholder={t("combat.concentrationPlaceholder")}
          aria-label={t("combat.concentrationSpell")}
          onChange={event => setSpellDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            const spell = spellDraft.trim() || t("combat.concentrating");
            update(row => ({ ...row, concentration: { ...row.concentration, spell } }), t("combat.concentrating"));
          }} />
      </div>
    </CombatSheet>}
  </section>;
}

/** One keypad for the whole party: type a score, Next moves to the following PC. Empty Next keeps the score. */
export function PartyInitiative({ rows, save, close, rollMissing }: {
  rows: Combatant[]; save: (id: string, initiative: number) => void; close: () => void; rollMissing: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState("");
  const row = rows[index];
  const value = Number(draft);
  const valid = draft === "" || (Number.isInteger(value) && Math.abs(value) <= 999);
  const last = index >= rows.length - 1;
  function next() {
    if (row && draft !== "") save(row.id, value);
    if (last) close();
    else { setIndex(index + 1); setDraft(""); }
  }
  return <CombatSheet title={t("combat.partyInitiative")} close={close}>
    <ol className="combat-party-list">
      {rows.map((entry, position) => <li key={entry.id}>
        <button type="button" className="combat-party-row" aria-pressed={position === index}
          onClick={() => { if (row && draft !== "") save(row.id, value); setIndex(position); setDraft(""); }}>
          <span>{entry.name}{entry.sheet?.initiativeBonus !== undefined &&
            <small> {t("combat.initBonusShort")} {signed(entry.sheet.initiativeBonus)}</small>}</span>
          <strong>{position === index && draft !== "" ? draft : needsInitiative(entry) ? "—" : entry.initiative}</strong>
        </button>
      </li>)}
    </ol>
    {row && <NumberPad key={row.id} value={draft} setValue={setDraft} max={999} signed
      label={row.name + ": " + t("combat.initiative")} />}
    <div className="combat-row">
      <Button variant="primary" disabled={!valid} onClick={next}>{t(last ? "combat.done" : "combat.nextPc")}</Button>
      {/* Players roll their own; this only fills PCs without a score (d20 + initiative bonus from the PC record). */}
      <Button variant="ghost" icon="dice" disabled={!rows.some(needsInitiative)} onClick={() => {
        if (row && draft !== "") save(row.id, value);
        setDraft("");
        rollMissing();
      }}>{t("combat.rollMissing")}</Button>
    </div>
  </CombatSheet>;
}
