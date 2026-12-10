import { useEffect, useRef, useState } from "react";
import { t } from "../../core/i18n.js";
import { Button, Card, Chip, Icon, entityIcon } from "../../core/ui/index.js";
import { ABILITIES, type EntityOf } from "@dmsp/shared";
import { CombatReference } from "./CombatReference.js";
import { CombatSheet, NumberPad, conditionLabel, signed } from "./CombatActions.js";
import { isDefeated, tracksHp, type Combatant } from "./model.js";

export function CombatPortrait({ row }: { row: Combatant }) {
  return <span className="combat-portrait" data-kind={row.kind ?? "monster"} aria-hidden="true">
    <Icon name={entityIcon(row.kind === "pc" ? "pc" : "monster")} />
  </span>;
}

export function CombatHp({ row }: { row: Combatant }) {
  const priorHp = useRef(row.hp);
  const flash = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const element = flash.current;
    const damaged = row.hp < priorHp.current;
    priorHp.current = row.hp;
    if (!element || !damaged || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animation = element.animate([{ opacity: 1 }, { opacity: 0 }], 300);
    return () => animation.cancel();
  }, [row.hp]);
  const percentage = row.maxHp > 0 ? 100 * row.hp / row.maxHp : 0;
  return <span className="combat-hp">
    <span className="combat-hp-value">{t("combat.hp")} {tracksHp(row) ? `${row.hp} / ${row.maxHp}${row.tempHp ? " +" + row.tempHp : ""}` : "—"}</span>
    {row.ac !== undefined && <span className="combat-ac">{t("combat.ac")} {row.ac}</span>}
    {tracksHp(row) && <span className="combat-hp-track" aria-hidden="true">
      <span className={percentage <= 25 ? "combat-hp-low" : undefined} style={{ width: percentage + "%" }} />
      <span ref={flash} className="combat-hp-flash" />
    </span>}
  </span>;
}

/** The DM's reference copy of a PC's combat numbers (typed once on the PC record). */
export function PcStatblock({ row }: { row: Combatant }) {
  const sheet = row.sheet ?? {};
  const facts: Array<[string, string | number | undefined]> = [
    [t("combat.ac"), row.ac],
    [t("combat.maxHp"), row.maxHp > 0 ? row.maxHp : undefined],
    [t("combat.speed"), sheet.speed],
    [t("combat.passivePerception"), sheet.passivePerception],
    [t("combat.spellDc"), sheet.spellSaveDc],
    [t("combat.initBonus"), sheet.initiativeBonus === undefined ? undefined : signed(sheet.initiativeBonus)],
  ];
  const saves = ABILITIES.flatMap(key => sheet.saves?.[key] === undefined ? [] : [t(`world.field.${key}`) + " " + signed(sheet.saves[key]!)]);
  const shown = facts.filter(([, value]) => value !== undefined);
  if (!shown.length && !saves.length && !sheet.notes) return null;
  return <section className="combat-statblock" aria-label={t("combat.pcSheet")}>
    <dl>
      {shown.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      {saves.length > 0 && <div className="combat-statblock-wide"><dt>{t("combat.saves")}</dt><dd>{saves.join(" · ")}</dd></div>}
    </dl>
    {sheet.notes && <p>{sheet.notes}</p>}
  </section>;
}

export function CombatantCard({ row, active, editable, update, remove, campaignId, monster }: {
  row: Combatant; active: boolean; editable: boolean; running: boolean; campaignId: string; monster?: EntityOf<"monster">;
  update: (change: (row: Combatant) => Combatant) => Promise<boolean>; remove: () => void;
}) {
  const [showReference, setShowReference] = useState(false);
  const [stats, setStats] = useState(false);
  return <Card as="section" className="combat-card" aria-label={row.name}>
    <header className="combat-profile">
      <CombatPortrait row={row} />
      <div>
        <p className="combat-eyebrow">{t(active ? "combat.active" : "combat.selected")}</p>
        <h2>{row.name}</h2>
        {row.kind !== "lair" && <CombatHp row={row} />}
      </div>
    </header>
    <div className="combat-card-body">
      {row.kind === "pc" && <PcStatblock row={row} />}
      {(row.ref || monster) && <details onToggle={event => setShowReference(event.currentTarget.open)}>
        <summary>{t("combat.referenceLink")}</summary>
        {showReference && <CombatReference refId={row.ref} campaignId={campaignId} monster={monster} />}
      </details>}
      {!!row.conditions.length && <div className="combat-row">
        {row.conditions.map(effect => <Chip key={effect.id}
          onRemove={editable ? () => void update(current => ({
            ...current, conditions: current.conditions.filter(entry => entry.id !== effect.id),
          })) : undefined}>{conditionLabel(effect)}</Chip>)}
      </div>}
      {editable && row.kind !== "lair" && <>
        <Chip selected={row.reactionUsed ?? false} onClick={() =>
          void update(current => ({ ...current, reactionUsed: !current.reactionUsed }))}>{t("combat.reactionUsed")}</Chip>
        {row.kind === "pc" && !isDefeated(row) && <details>
          <summary>{t("combat.deathSaves")}</summary>
          {(["successes", "failures"] as const).map(key => <div className="combat-row" key={key}>
            {t(`combat.death.${key}`)}
            {[1, 2, 3].map(count => <Chip key={count} selected={(row.deathSaves?.[key] ?? 0) >= count}
              onClick={() => void update(current => ({
                ...current, deathSaves: { successes: 0, failures: 0, ...current.deathSaves,
                  [key]: current.deathSaves?.[key] === count ? count - 1 : count },
              }))}>{count}</Chip>)}
          </div>)}
        </details>}
        {row.kind !== "pc" && row.legendary && <div className="combat-row">
          {t("combat.legendary")}
          {Array.from({ length: row.legendary.max }, (_, index) => <Chip key={index} selected={row.legendary!.used > index}
            onClick={() => void update(current => current.legendary ? { ...current, legendary: {
              ...current.legendary, used: current.legendary.used === index + 1 ? index : index + 1,
            } } : current)}>{index + 1}</Chip>)}
        </div>}
        <label>{t("combat.concentrationSpell")}
          <input key={row.id} maxLength={120} defaultValue={row.concentration?.spell ?? ""}
            onBlur={event => {
              const spell = event.target.value.trim();
              if (spell !== (row.concentration?.spell ?? "")) void update(current => ({
                ...current, concentration: spell ? { ...current.concentration, spell } : undefined,
              }));
            }} />
        </label>
        {row.concentration && <Chip>{row.concentration.spell}</Chip>}
        {row.concentration?.dc && <div className="combat-row" role="status">
          <strong>{t("combat.concentrationSave").replace("{dc}", String(row.concentration.dc))}</strong>
          <Button onClick={() => void update(current => ({ ...current,
            concentration: current.concentration ? { spell: current.concentration.spell } : undefined,
          }))}>{t("combat.kept")}</Button>
          <Button onClick={() => void update(current => ({ ...current, concentration: undefined }))}>{t("combat.lost")}</Button>
        </div>}
      </>}
      {editable && <details>
        <summary>{t("combat.editCombatant")}</summary>
        {row.kind !== "lair" && <CombatInitiative row={row} update={updated =>
          update(current => ({ ...current, initiative: updated.initiative }))} />}
        {row.kind !== "lair" && <Button onClick={() => setStats(true)}>{t("combat.editStats")}</Button>}
        {/* Legendary actions are pre-filled from the stat block; homebrew monsters can opt in here. */}
        {row.kind !== "pc" && row.kind !== "lair" && !row.legendary && <Button
          onClick={() => void update(current => ({ ...current, legendary: { max: 3, used: 0 } }))}>{t("combat.legendary")}</Button>}
        {stats && <CombatSheet title={t("combat.editStats")} close={() => setStats(false)}>
          <form className="combat-row" onSubmit={event => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const maxHp = Number(fields.get("maxHp"));
            const ac = fields.get("ac");
            void update(current => ({
              ...current, maxHp, ac: ac === "" ? undefined : Number(ac), hp: current.maxHp ? Math.min(current.hp, maxHp) : maxHp,
            }));
            setStats(false);
          }}>
            <label>{t("combat.maxHp")}<input type="number" name="maxHp" min={0} max={999999} required={row.kind !== "pc"} defaultValue={tracksHp(row) ? row.maxHp : undefined} /></label>
            <label>{t("combat.ac")}<input type="number" name="ac" min={0} max={999999} required={row.kind === "pc"} defaultValue={row.ac} /></label>
            <Button type="submit" variant="primary">{t("combat.setHp")}</Button>
          </form>
        </CombatSheet>}
        <Button variant="danger" onClick={remove}>{t("combat.removeCombatant")}</Button>
      </details>}
    </div>
  </Card>;
}

export function CombatInitiative({ row, update, compact }: { row: Combatant; compact?: boolean; update: (row: Combatant) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string>();
  const value = Number(draft);
  const label = row.name + " · " + t("combat.initiative") + " " + row.initiative;
  return <>
    {compact
      ? <button type="button" className="combat-score" aria-label={label} onClick={() => setDraft(String(row.initiative))}>{row.initiative}</button>
      : <Button onClick={() => setDraft(String(row.initiative))}>{label}</Button>}
    {draft !== undefined && <CombatSheet title={row.name + " · " + t("combat.initiative")} close={() => setDraft(undefined)}>
      <NumberPad value={draft} setValue={setDraft} max={999} signed label={row.name + " · " + t("combat.initiative")} />
      <Button variant="primary" disabled={!draft || !Number.isInteger(value) || Math.abs(value) > 999} onClick={() => {
        void update({ ...row, initiative: value });
        setDraft(undefined);
      }}>{t("combat.saveInitiative")}</Button>
    </CombatSheet>}
  </>;
}
