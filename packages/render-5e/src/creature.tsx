import { Entries } from "./entries.js";
import { Inline } from "./inline.js";
import type { RenderOptions } from "./inline.js";
import { abilities, abilityName, array, capitalize, join, object, signed, text } from "./values.js";

const sizes: Record<string, string> = { T: "Tiny", S: "Small", M: "Medium", L: "Large", H: "Huge", G: "Gargantuan" };
const alignments: Record<string, string> = {
  L: "lawful", C: "chaotic", G: "good", E: "evil", N: "neutral", U: "unaligned", A: "any alignment",
  NX: "neutral", NY: "neutral",
};
const xpByCr: Record<string, number> = {
  "1/8": 25, "1/4": 50, "1/2": 100,
  ...Object.fromEntries([
    10, 200, 450, 700, 1100, 1800, 2300, 2900, 3900, 5000, 5900, 7200, 8400, 10000,
    11500, 13000, 15000, 18000, 20000, 22000, 25000, 33000, 41000, 50000, 62000,
    75000, 90000, 105000, 120000, 135000, 155000,
  ].map((xp, cr) => [cr, xp])),
};

function alignment(value: unknown): string {
  const values = array(value);
  if (values.some(value => typeof value === "object")) {
    return join(values.map(value => {
      const entry = object(value);
      if (typeof value === "string") return alignment(value);
      const label = text(entry.special) || alignment(entry.alignment);
      return label + (entry.chance == null ? "" : " (" + text(entry.chance) + "%)");
    }), " or ");
  }
  const codes = values.map(text);
  const any: Record<string, string> = {
    "L NX C G NY E": "any alignment", "L NX C NY E": "any non-good alignment",
    "L NX C G NY": "any non-evil alignment", "NX C G NY E": "any non-lawful alignment",
    "L NX G NY E": "any non-chaotic alignment", "L C G E": "any non-neutral alignment",
    "NX NY": "neutral",
  };
  return any[codes.join(" ")] ?? join(codes.map(code => alignments[code] ?? code), " ");
}

function creatureType(value: unknown): string {
  const data = object(value);
  const type = object(data.type);
  const names = text(data.type ?? value) || join(array(type.choose).map(text), " or ");
  const tags = join(array(data.tags).map(tag => text(tag) || join([
    text(object(tag).prefix), text(object(tag).tag),
  ], " ")));
  return join([text(data.swarmSize) && "swarm of " + (sizes[text(data.swarmSize)] ?? text(data.swarmSize)),
    names + (data.swarmSize && names ? "s" : "") + (tags ? " (" + tags + ")" : "")], " ");
}

function armorClass(value: unknown): string {
  return join(array(value).map(value => {
    const ac = object(value);
    const from = join(array(ac.from).map(text));
    return text(ac.special) || join([text(ac.ac ?? value) + (from ? " (" + from + ")" : ""), text(ac.condition)], " ");
  }));
}

function speed(value: unknown): string {
  if (typeof value === "number") return value + " ft.";
  if (typeof value === "string") return value;
  const speeds = object(value);
  const alternate = object(speeds.alternate);
  const movement = (raw: unknown, mode: string) => {
    const data = object(raw);
    const amount = text(data.number ?? raw);
    const condition = text(data.condition);
    return join([mode === "walk" ? "" : mode, amount && amount + " ft.",
      condition || (mode === "fly" && speeds.canHover ? "(hover)" : "")], " ");
  };
  const choice = object(speeds.choose);
  const choices = join(array(choice.from).map(text), " or ");
  return join([
    ...["walk", "burrow", "climb", "fly", "swim"].flatMap(mode =>
      [...array(speeds[mode]), ...array(alternate[mode])].map(raw => movement(raw, mode))),
    choices && join([choices, text(choice.amount) + " ft.", text(choice.note)], " "),
    text(speeds.special),
  ]);
}

function bonuses(value: unknown, label: (key: string) => string): string {
  const data = object(value);
  return join([
    ...Object.entries(data).filter(([key]) => key !== "other" && key !== "special").map(([key, value]) => {
      const mod = text(value);
      return mod && label(key) + " {@d20 " + mod + "}";
    }),
    text(data.special),
    ...array(data.other).map(option => {
      const choices = bonuses(object(option).oneOf, label);
      return choices && "one of " + choices;
    }),
  ]);
}

function defenses(value: unknown, key: string, separator = ", "): string {
  return join(array(value).map(value => {
    if (typeof value === "string") return key === "conditionImmune" ? "{@condition " + value + "}" : value;
    const data = object(value);
    return text(data.special) || join([
      text(data.preNote), defenses(data[key], key), text(data.note),
    ], " ");
  }), separator);
}

function spellList(value: unknown): string {
  return join(array(value).map(value => text(value) || join([text(object(value).entry), text(object(value).note)], " ")));
}

function ordinal(level: number): string {
  if (level === 1) return "1st";
  if (level === 2) return "2nd";
  if (level === 3) return "3rd";
  return level + "th";
}

function Spellcasting({ value, options }: { value: unknown; options: RenderOptions }) {
  const spell = object(value);
  const levels = Object.entries(object(spell.spells)).map(([level, value]) => {
    const data = object(value);
    const slots = text(data.slots);
    const rank = Number(level);
    const label = rank === 0 ? "Cantrips (at will)" : ordinal(rank) + " level"
      + (slots ? " (" + slots + (slots === "1" ? " slot)" : " slots)") : "");
    return [label, spellList(data.spells)] as const;
  });
  const limited = Object.entries({ rest: "rest", daily: "day", weekly: "week", monthly: "month", yearly: "year" })
    .flatMap(([key, period]) => Object.entries(object(spell[key])).map(([count, list]) =>
      [count.replace(/e$/, "") + "/" + period + (count.endsWith("e") ? " each" : ""), spellList(list)] as const));
  return <>
    <NamedEntries value={{ name: spell.name ?? "Spellcasting", entries: spell.headerEntries }} options={options} />
    {([["At will", spellList(spell.will)], ["Constant", spellList(spell.constant)], ...limited, ...levels] as const)
      .map(([label, list]) => list && <p key={label}><strong>{label}:</strong> <Inline value={list} {...options} /></p>)}
    {spell.footerEntries != null && <Entries entries={spell.footerEntries} {...options} />}
  </>;
}

function NamedEntries({ value, options }: { value: unknown; options: RenderOptions }) {
  const entry = object(value);
  const content = entry.entries ?? entry.entry;
  const attackDamage = JSON.stringify(content ?? "").match(/\{@(?:hit|d20) [^}]*\}.*?\{@damage ([^}|]+)[^}]*\}/)?.[1];
  return <Entries entries={Object.keys(entry).length ? { ...entry, type: "item" } : value}
    {...options} rollEntry={text(entry.name)} attackDamage={attackDamage} />;
}

function Section({ title, value, intro, options }: {
  title: string; value: unknown; intro?: unknown; options: RenderOptions;
}) {
  const entries = array(value);
  if (!entries.length) return null;
  return <section className="r5e-creature-section">
    <h3>{title}</h3>
    {intro != null && <Entries entries={intro} {...options} />}
    {entries.map((entry, index) => <NamedEntries key={index} value={entry} options={options} />)}
  </section>;
}

export function CreatureStatBlock({ creature, ...options }: {
  creature: Record<string, unknown>;
} & RenderOptions): JSX.Element {
  const name = text(creature.name);
  const size = join(array(creature.size).map(size => sizes[text(size)] ?? text(size)), " or ");
  const kind = join([size, creatureType(creature.type)], " ");
  const description = join([kind, alignment(creature.alignment)]);
  const hp = object(creature.hp);
  const average = text(hp.average ?? creature.hp);
  const formula = text(hp.formula);
  const crData = object(creature.cr);
  const cr = text(crData.cr ?? creature.cr);
  const rank = ({ "1/8": 0.125, "1/4": 0.25, "1/2": 0.5 } as Record<string, number>)[cr] ?? Number(cr);
  const xp = typeof crData.xp === "number" ? crData.xp
    : cr === "0" && creature.xp === 0 ? 0 : xpByCr[cr];
  const proficiency = text(creature.pbNote) || (cr && Number.isFinite(rank) ? signed(2 + Math.floor(Math.max(0, rank - 1) / 4)) : "");
  const senses = join([...array(creature.senses).map(text), creature.passive == null ? "" : "passive Perception " + text(creature.passive)]);
  const basics = [
    ["Armor Class", armorClass(creature.ac)],
    ["Hit Points", text(hp.special) || join([average, formula && "({@dice " + formula + "})"], " ")],
    ["Speed", speed(creature.speed)],
    ["Challenge", cr && cr + (xp == null ? "" : " (" + xp.toLocaleString("en-US") + " XP)")],
  ];
  const details = [
    ["Saving Throws", bonuses(creature.save, key => key.toUpperCase())],
    ["Skills", bonuses(creature.skill, key => capitalize(key))],
    ["Damage Vulnerabilities", defenses(creature.vulnerable, "vulnerable", "; ")],
    ["Damage Resistances", defenses(creature.resist, "resist", "; ")],
    ["Damage Immunities", defenses(creature.immune, "immune", "; ")],
    ["Condition Immunities", defenses(creature.conditionImmune, "conditionImmune", "; ")],
    ["Senses", senses],
    ["Languages", join(array(creature.languages).map(text)) || "\u2014"],
    ["Proficiency Bonus", proficiency],
  ];
  const legendaryCount = text(creature.legendaryActions ?? 3);
  const actor = creature.isNamedCreature ? name : "The " + (text(creature.shortName) || name.toLowerCase() || "creature");
  const legendaryIntro = creature.legendaryHeader ?? (actor + " can take " + legendaryCount
    + " legendary actions, choosing from the options below. Only one legendary action option can be used at a time"
    + " and only at the end of another creature's turn. " + actor
    + " regains spent legendary actions at the start of its turn.");
  const rows = (items: string[][], className = "r5e-stats") => <dl className={className}>{items.map(([label, value]) =>
    value && <div key={label}><dt>{label}</dt>{" "}<dd><Inline value={value} {...options} /></dd></div>)}</dl>;
  return <article className="r5e r5e-creature">
    <header><h2>{name}</h2>{description && <p className="r5e-subtitle"><Inline value={description} {...options} /></p>}</header>
    {rows(basics, "r5e-key-stats")}
    <div className="r5e-creature-columns">
      <div className="r5e-creature-core">
        <dl className="r5e-abilities">{Object.keys(abilities).map(key => {
          const score = creature[key];
          return <div key={key}><dt><abbr title={abilityName(key)}>{key.toUpperCase()}</abbr></dt>
            <dd>{typeof score === "number" ? score + " (" + signed(Math.floor((score - 10) / 2)) + ")" : "\u2014"}</dd></div>;
        })}</dl>
        {rows(details)}
      </div>
      <div className="r5e-creature-actions">
        {[
          ["Actions", creature.action, creature.actionHeader],
          ["Bonus Actions", creature.bonus, creature.bonusHeader],
          ["Reactions", creature.reaction, creature.reactionHeader],
          ["Legendary Actions", creature.legendary, legendaryIntro],
          ["Mythic Actions", creature.mythic, creature.mythicHeader],
        ].map(([title, value, intro]) =>
          <Section key={text(title)} title={text(title)} value={value} intro={intro} options={options} />)}
      </div>
      <div className="r5e-creature-traits">
        {array(creature.trait).map((entry, index) => <NamedEntries key={index} value={entry} options={options} />)}
        {array(creature.spellcasting).map((entry, index) => <Spellcasting key={index} value={entry} options={options} />)}
      </div>
    </div>
  </article>;
}
