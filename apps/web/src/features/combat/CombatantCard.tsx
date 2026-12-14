import { useEffect, useRef, useState } from "react";
import { t } from "../../core/i18n.js";
import { Badge, Button, Card, Chip, Icon, entityIcon } from "../../core/ui/index.js";
import { ABILITIES, type EntityOf } from "@dmsp/shared";
import { useDice } from "../reference/dice/index.js";
import { CombatReference } from "./CombatReference.js";
import { CombatSheet, NumberPad, conditionLabel, signed } from "./CombatActions.js";
import { freshRecord } from "../map/requests.js";
import { hpState, isDefeated, rollRecharge, sideOf, tracksHp, type Combatant, type Resource, type Side } from "./model.js";

const sides: Side[] = ["enemy", "ally", "neutral"];

/** "Bloodied", "Down" or "Defeated" as a badge; nothing while healthy. */
export function HpStateBadge({ row }: { row: Combatant }) {
  const state = hpState(row);
  if (state === "healthy") return null;
  if (state === "bloodied") return <span className="combat-status combat-bloodied"><Icon name="droplet" />{t("combat.bloodied")}</span>;
  if (state === "down") return <span className="combat-status"><Icon name="heart" />{t("combat.down")}</span>;
  return <span className="combat-status"><Icon name="skull" />{t("combat.defeated")}</span>;
}

export function resourceLabel(entry: Resource) {
  if (entry.kind === "slot") return t("combat.slotLevel").replace("{level}", String(entry.level ?? 1));
  if (entry.kind === "recharge") {
    const from = entry.recharge ?? 6;
    return entry.name + " · " + t("combat.recharge").replace("{range}", from < 6 ? from + "–6" : "6");
  }
  return entry.name + " · " + entry.max + "×";
}

/** Recharge abilities as available/used toggles with a d6 button; uses and slots as tappable pips. */
function ResourceList({ row, editable, update }: { row: Combatant; editable: boolean; update: CardUpdate }) {
  const resources = row.resources ?? [];
  if (!resources.length) return null;
  const change = (id: string, next: (entry: Resource) => Resource, message?: (entry: Resource) => string) =>
    void update(current => ({ ...current, resources: current.resources?.map(entry => entry.id === id ? next(entry) : entry) }),
      message && (() => {
        const entry = row.resources?.find(item => item.id === id);
        return entry ? message(entry) : undefined;
      })());
  return <section className="combat-resources" aria-label={t("combat.resources")}>
    <h3 className="combat-eyebrow">{t("combat.resources")}</h3>
    {resources.map(entry => entry.kind === "recharge" ? <div className="combat-row combat-resource" key={entry.id}>
      <Chip icon="zap" selected={entry.used < entry.max}
        onClick={editable ? () => change(entry.id, current => ({ ...current, used: current.used ? 0 : 1 })) : undefined}>
        {resourceLabel(entry)} · {t(entry.used < entry.max ? "combat.available" : "combat.spent")}
      </Chip>
      {entry.lastRoll !== undefined && <small className="combat-muted">d6 {entry.lastRoll}</small>}
      {editable && entry.used >= entry.max && <Button icon="dice" onClick={() => {
        // Roll once here so the log and the saved value agree.
        const rolled = rollRecharge(entry);
        change(entry.id, () => rolled, () => t(rolled.used ? "combat.notRecharged" : "combat.recharged")
          .replace("{name}", entry.name).replace("{roll}", String(rolled.lastRoll)));
      }}>{t("combat.rollRecharge").replace("{name}", entry.name)}</Button>}
    </div> : <div className="combat-row combat-resource" key={entry.id} role="group" aria-label={resourceLabel(entry)}>
      <span>{entry.kind === "slot" ? resourceLabel(entry) : entry.name}</span>
      {Array.from({ length: entry.max }, (_, index) => <Chip key={index} selected={entry.used > index}
        onClick={editable ? () => change(entry.id, current => ({ ...current, used: current.used === index + 1 ? index : index + 1 }))
          : undefined}>
        {index + 1}</Chip>)}
    </div>)}
  </section>;
}

function AddResource({ update }: { update: CardUpdate }) {
  const [kind, setKind] = useState<Resource["kind"]>("recharge");
  return <form className="combat-row" aria-label={t("combat.addResource")} onSubmit={event => {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const name = String(fields.get("name") ?? "").trim().slice(0, 120);
    const value = Number(fields.get("value"));
    if (!name || !Number.isInteger(value)) return;
    const entry: Resource = kind === "recharge"
      ? { id: freshRecord().id, name, kind, max: 1, used: 0, recharge: Math.min(6, Math.max(2, value)) }
      : { id: freshRecord().id, name, kind, max: Math.min(20, Math.max(1, value)), used: 0,
        ...(kind === "slot" && { level: Math.min(9, Math.max(1, Number(fields.get("level")) || 1)) }) };
    void update(current => (current.resources?.length ?? 0) >= 30 ? current
      : { ...current, resources: [...current.resources ?? [], entry] });
    form.reset();
  }}>
    <label>{t("combat.resourceKind")}
      <select value={kind} onChange={event => setKind(event.target.value as Resource["kind"])}>
        {(["recharge", "uses", "slot"] as const).map(key => <option key={key} value={key}>{t(`combat.resourceKind.${key}`)}</option>)}
      </select>
    </label>
    <label>{t("combat.resourceName")}<input name="name" required maxLength={120} /></label>
    <label>{t(kind === "recharge" ? "combat.rechargeOn" : "combat.uses")}
      <input key={kind} name="value" type="number" required min={kind === "recharge" ? 2 : 1} max={kind === "recharge" ? 6 : 20}
        defaultValue={kind === "recharge" ? 5 : 1} /></label>
    {kind === "slot" && <label>{t("combat.spellLevel")}<input name="level" type="number" required min={1} max={9} defaultValue={1} /></label>}
    <Button type="submit" icon="plus">{t("combat.addResource")}</Button>
  </form>;
}

type CardUpdate = (change: (row: Combatant) => Combatant, message?: string) => Promise<boolean>;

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
      <span className={percentage <= 25 ? "combat-hp-low" : percentage <= 50 ? "combat-hp-bloodied" : undefined} style={{ width: percentage + "%" }} />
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

export function CombatantCard({ row, active, editable, update, remove, campaignId, monster, setScore, enter, hold }: {
  row: Combatant; active: boolean; editable: boolean; running: boolean; campaignId: string; monster?: EntityOf<"monster">;
  update: CardUpdate; remove: () => void; setScore: (initiative: number) => Promise<boolean>;
  /** Brings a waiting reinforcement in (rolls initiative). */
  enter?: () => void;
  /** Holds the combatant back as a reinforcement. */
  hold?: () => void;
}) {
  const dice = useDice();
  const [showReference, setShowReference] = useState(false);
  const [stats, setStats] = useState(false);
  const monsterLike = row.kind !== "pc" && row.kind !== "lair";
  return <Card as="section" className="combat-card" aria-label={row.name} data-hp-state={hpState(row)}>
    <header className="combat-profile">
      <CombatPortrait row={row} />
      <div>
        <p className="combat-eyebrow">{t(row.waiting ? "combat.waiting" : active ? "combat.active" : "combat.selected")}</p>
        <h2>{row.name}</h2>
        <span className="combat-fighter-status">
          <HpStateBadge row={row} />
          {monsterLike && sideOf(row) !== "enemy" && <Badge tone="info">{t(`combat.side.${sideOf(row)}`)}</Badge>}
        </span>
        {row.kind !== "lair" && <CombatHp row={row} />}
      </div>
    </header>
    <div className="combat-card-body">
      {row.note && <p className="combat-note">{row.note}</p>}
      {editable && enter && <Button variant="primary" icon="forward" onClick={enter}>
        {t("combat.enterNamed").replace("{name}", row.name)}</Button>}
      {monsterLike && editable && <div className="combat-row" role="group" aria-label={t("combat.side")}>
        <span>{t("combat.side")}</span>
        {sides.map(side => <Chip key={side} selected={sideOf(row) === side} onClick={() => {
          if (sideOf(row) !== side) void update(current => ({ ...current, side }),
            row.name + " · " + t("combat.sideChanged").replace("{side}", t(`combat.side.${side}`)));
        }}>{t(`combat.side.${side}`)}</Chip>)}
      </div>}
      {monsterLike && <ResourceList row={row} editable={editable} update={update} />}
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
          <Button icon="dice" onClick={() => {
            const con = row.sheet?.saves?.con;
            const expr = con === undefined ? "1d20" : con >= 0 ? `1d20+${con}` : `1d20${con}`;
            dice.roll(expr, `${row.name} · ${t("combat.concentrationSave").replace("{dc}", String(row.concentration!.dc))}`);
          }}>{t("combat.concentrationRoll")}</Button>
          <Button onClick={() => void update(current => ({ ...current,
            concentration: current.concentration ? { spell: current.concentration.spell } : undefined,
          }))}>{t("combat.kept")}</Button>
          <Button variant="danger" onClick={() => void update(current => ({ ...current, concentration: undefined }))}>{t("combat.lost")}</Button>
        </div>}
      </>}
      {editable && <details>
        <summary>{t("combat.editCombatant")}</summary>
        {row.kind !== "lair" && !row.waiting && <CombatInitiative row={row} update={updated => setScore(updated.initiative)} />}
        {hold && <Button icon="hourglass" onClick={hold}>{t("combat.holdBack")}</Button>}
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
            const name = String(fields.get("name") ?? "").trim().slice(0, 120);
            const note = String(fields.get("note") ?? "").trim().slice(0, 200);
            void update(current => ({
              ...current, name: name || current.name, note: note || undefined,
              maxHp, ac: ac === "" ? undefined : Number(ac), hp: current.maxHp ? Math.min(current.hp, maxHp) : maxHp,
            }));
            setStats(false);
          }}>
            <label>{t("combat.combatantName")}<input name="name" required maxLength={120} defaultValue={row.name} /></label>
            <label>{t("combat.maxHp")}<input type="number" name="maxHp" min={0} max={999999} required={row.kind !== "pc"} defaultValue={tracksHp(row) ? row.maxHp : undefined} /></label>
            <label>{t("combat.ac")}<input type="number" name="ac" min={0} max={999999} required={row.kind === "pc"} defaultValue={row.ac} /></label>
            <label className="combat-wide">{t("combat.note")}<input name="note" maxLength={200} defaultValue={row.note ?? ""} /></label>
            <Button type="submit" variant="primary">{t("combat.setHp")}</Button>
          </form>
        </CombatSheet>}
        {monsterLike && <details>
          <summary>{t("combat.addResource")}</summary>
          {!!row.resources?.length && <div className="combat-row">
            {row.resources.map(entry => <Chip key={entry.id} onRemove={() => void update(current => ({
              ...current, resources: current.resources?.filter(item => item.id !== entry.id),
            }))}>{resourceLabel(entry)}</Chip>)}
          </div>}
          <AddResource update={update} />
        </details>}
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
