import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "../../core/i18n.js";
import { Button, Chip, IconButton, type IconName } from "../../core/ui/index.js";
import { freshRecord } from "../map/requests.js";
import type { Combatant, Condition, Encounter } from "./model.js";

const conditions = ["prone", "frightened", "grappled", "restrained", "poisoned", "stunned", "incapacitated",
  "paralyzed", "petrified", "blinded", "deafened", "charmed", "invisible", "unconscious", "exhaustion"] as const;
type Kind = typeof conditions[number];
const conditionIcons: Record<Kind, IconName> = {
  prone: "chevron-down", frightened: "warning", grappled: "lock", restrained: "lock", poisoned: "skull",
  stunned: "error", incapacitated: "error", paralyzed: "lock", petrified: "mountain", blinded: "eye-off",
  deafened: "warning", charmed: "gem", invisible: "eye-off", unconscious: "moon", exhaustion: "chevron-down",
};

export function conditionIcon(effect: Condition) {
  const kind = conditions.find(key => key === effect.kind);
  return kind ? conditionIcons[kind] : "warning";
}
type RowChange = (row: Combatant, encounter: Encounter) => Combatant;

export function conditionLabel(effect: Condition) {
  const kind = conditions.find(key => key === effect.kind);
  return kind ? t(`combat.condition.${kind}`) : effect.name;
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

export function NumberPad({ value, setValue, signed = false, max = 999999 }: {
  value: string; setValue: (value: string) => void; signed?: boolean; max?: number;
}) {
  const [replace, setReplace] = useState(true);
  return <>
    <input type="number" aria-label={t("combat.amount")} min={signed ? -max : 0} max={max} value={value}
      onChange={event => setValue(event.target.value)} />
    <div className="combat-keypad">
      {["1", "2", "3", "4", "5", "6", "7", "8", "9", signed ? "±" : "C", "0", "⌫"].map(key =>
        <Button key={key} aria-label={key === "⌫" ? t("combat.backspace") : key === "C" ? t("combat.clear") : key}
          onClick={() => {
            const next = key === "C" ? "" : key === "⌫" ? value.slice(0, -1) :
              key === "±" ? String(-Number(value)) : replace ? key : value + key;
            if (Math.abs(Number(next)) <= max) setValue(next);
            setReplace(false);
          }}>{key}</Button>)}
    </div>
  </>;
}

export function CombatActions({ selected, targetCount, amount, setAmount, half, setHalf, changeHp, clear, update }: {
  selected: Combatant; targetCount: number; amount: string; setAmount: (value: string) => void;
  half: boolean; setHalf: (value: boolean) => void; changeHp: (delta: number) => void; clear: () => void;
  update: (change: RowChange) => void;
}) {
  const [sheet, setSheet] = useState<"hp" | "conditions">();
  const [duration, setDuration] = useState<"round" | "source" | "manual">("round");
  const points = Number(amount);
  const invalid = !amount || !Number.isInteger(points) || points < 0 || points > 999999;

  function toggleCondition(row: Combatant, encounter: Encounter, kind: Kind): Combatant {
    const existing = row.conditions.find(effect => effect.kind === kind);
    if (existing) return { ...row, conditions: row.conditions.filter(effect => effect !== existing) };
    if (row.conditions.length >= 30) return row;
    const source = encounter.activeId ?? row.id;
    const expiresOn = duration === "manual" ? undefined : {
      combatantId: source,
      at: duration === "source" ? "end" as const : "start" as const,
      round: encounter.round === 0 && duration === "round" ? 2 : encounter.round + 1,
    };
    return { ...row, conditions: [...row.conditions, {
      id: freshRecord().id, name: t(`combat.condition.${kind}`), kind, turns: null, expiresOn,
    }] };
  }

  return <div className="combat-actions combat-row">
    <strong>{targetCount ? t("combat.targetCount").replace("{count}", String(targetCount)) : selected.name}</strong>
    {!!targetCount && <Button onClick={clear}>{t("combat.clear")}</Button>}
    <Button onClick={() => setSheet("hp")}>{t("combat.amount")} {amount || "0"}</Button>
    <Button variant="danger" disabled={invalid} onClick={() => changeHp(-(half ? Math.floor(points / 2) : points))}>{t("combat.damage")}</Button>
    <Button disabled={invalid} onClick={() => changeHp(points)}>{t("combat.heal")}</Button>
    <Chip selected={half} onClick={() => setHalf(!half)}>{t("combat.half")}</Chip>
    <Button onClick={() => setSheet("conditions")}>{t("combat.conditions")}</Button>
    {sheet === "hp" && <CombatSheet title={t("combat.amount")} close={() => setSheet(undefined)}>
      <NumberPad value={amount} setValue={setAmount} />
      <div className="combat-row">
        <Button disabled={invalid} onClick={() => {
          update(row => {
            const hp = Math.min(row.maxHp, points);
            return {
              ...row, hp,
              ...(hp === 0 && { concentration: undefined }),
              ...(row.kind !== "pc" && row.kind !== "lair" && { defeated: hp === 0 }),
              ...(hp > 0 && { defeated: false, deathSaves: { successes: 0, failures: 0 } }),
            };
          });
          setSheet(undefined);
        }}>{t("combat.setHp")}</Button>
        <Button disabled={invalid} onClick={() => {
          update(row => ({ ...row, tempHp: points }));
          setSheet(undefined);
        }}>{t("combat.tempHp")}</Button>
      </div>
    </CombatSheet>}
    {sheet === "conditions" && <CombatSheet title={t("combat.conditions")} close={() => setSheet(undefined)}>
      <div className="combat-row">
        {(["round", "source", "manual"] as const).map(key =>
          <Chip key={key} selected={duration === key} onClick={() => setDuration(key)}>{t(`combat.duration.${key}`)}</Chip>)}
      </div>
      <div className="combat-condition-grid">
        {conditions.map(kind => <Chip key={kind} icon={conditionIcons[kind]}
          selected={!targetCount && selected.conditions.some(effect => effect.kind === kind)}
          onClick={() => update((row, state) => toggleCondition(row, state, kind))}>{t(`combat.condition.${kind}`)}</Chip>)}
        <Chip icon="flame" selected={!targetCount && !!selected.concentration} onClick={() => update(row => ({
          ...row, concentration: row.concentration ? undefined : { spell: t("combat.concentrating") },
        }))}>{t("combat.concentrating")}</Chip>
      </div>
    </CombatSheet>}
  </div>;
}
