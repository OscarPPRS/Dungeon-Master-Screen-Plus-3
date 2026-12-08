import type { BookRecord } from "@dmsp/shared";
import { CreatureStatBlock } from "./creature.js";
import { Entries } from "./entries.js";
import { Inline } from "./inline.js";
import type { RenderOptions } from "./inline.js";
import { array, capitalize, join, object, text } from "./values.js";

const schools: Record<string, string> = {
  A: "Abjuration", C: "Conjuration", D: "Divination", E: "Enchantment",
  V: "Evocation", I: "Illusion", N: "Necromancy", T: "Transmutation",
};
const itemTypes: Record<string, string> = {
  A: "Ammunition", AF: "Ammunition", AT: "Artisan's Tools", EXP: "Explosive",
  FD: "Food and Drink", G: "Adventuring Gear", GS: "Gaming Set", HA: "Heavy Armor",
  INS: "Instrument", LA: "Light Armor", M: "Melee Weapon", MA: "Medium Armor",
  MNT: "Mount", MR: "Master Rune", OTH: "Other", P: "Potion", R: "Ranged Weapon",
  RD: "Rod", RG: "Ring", S: "Shield", SC: "Scroll", SCF: "Spellcasting Focus",
  SHP: "Vehicle (Water)", SPC: "Vehicle (Space)", T: "Tools", TAH: "Tack and Harness",
  TG: "Trade Good", VEH: "Vehicle (Land)", WD: "Wand", W: "Wondrous Item",
};

function timed(number: unknown, unit: unknown): string {
  const name = text(unit).replace(/^bonus$/, "bonus action");
  return join([text(number), name + (Number(number) > 1 && !name.endsWith("s") ? "s" : "")], " ");
}

function range(value: unknown): string {
  const data = object(value);
  const distance = object(data.distance);
  const type = text(data.type);
  const distanceType = text(distance.type);
  const amount = text(distance.amount);
  const unit = distanceType === "feet" ? "foot" : distanceType.replace(/s$/, "");
  if (type === "special") return "Special";
  if (type === "point") return amount ? amount + " " + (amount === "1" ? unit : distanceType) : capitalize(distanceType);
  return type && "Self (" + join([amount && amount + "-" + unit, type], " ") + ")";
}

function duration(value: unknown): string {
  return join(array(value).map(value => {
    const data = object(value);
    const time = object(data.duration);
    switch (data.type) {
      case "instant": return "Instantaneous";
      case "permanent": {
        const ends = join(array(data.ends).map(end => ({
          dispel: "dispelled", trigger: "triggered", discharge: "discharged",
        })[text(end)] ?? text(end)), " or ");
        return ends ? "Until " + ends : "Permanent";
      }
      case "timed": return (data.concentration ? "Concentration, up to " : data.upTo || time.upTo ? "Up to " : "")
        + timed(time.amount, time.type);
      default: return capitalize(text(data.type));
    }
  }), " or ");
}

function classes(value: unknown): string {
  const lists = object(value);
  const names = array(Array.isArray(value) ? value : lists.fromClassList).map(entry => text(object(entry).name ?? entry));
  const variants = array(lists.fromClassListVariant).map(entry => text(object(entry).name));
  const subclasses = array(lists.fromSubclass).map(value => {
    const entry = object(value);
    return join([text(object(entry.class).name), text(object(entry.subclass).name)], " / ");
  });
  return join([...new Set([...names, ...variants, ...subclasses])]);
}

function spellDetails(record: BookRecord, raw: Record<string, unknown>) {
  const level = Number(raw.level ?? record.facets.level);
  const schoolId = text(raw.school ?? record.facets.school);
  const school = schools[schoolId] ?? schoolId;
  const levelText = level === 0 ? join([school, "cantrip"], " ") : Number.isFinite(level)
    ? join([level + (level === 1 ? "st" : level === 2 ? "nd" : level === 3 ? "rd" : "th") + "-level", school.toLowerCase()], " ")
    : school;
  const components = object(raw.components);
  const material = text(object(components.m).text ?? components.m);
  return {
    subtitle: join([levelText, object(raw.meta).ritual ? "(ritual)" : ""], " "),
    details: [
      ["Casting Time", join(array(raw.time).map(value => {
        const time = object(value);
        return join([timed(time.number, time.unit), text(time.condition)]);
      }), " or ")],
      ["Range", range(raw.range)],
      ["Components", join([components.v ? "V" : "", components.s ? "S" : "",
        components.m ? "M" + (material ? " (" + material + ")" : "") : "", components.r ? "R" : ""])],
      ["Duration", duration(raw.duration)],
      ["Classes", classes(record.facets.classes) || classes(raw.classes)],
    ],
  };
}

function itemDetails(record: BookRecord, raw: Record<string, unknown>) {
  const itemType = text(raw.type ?? record.facets.itemType);
  const type = [itemType, text(raw.typeAlt)].filter(Boolean).map(type => itemTypes[type.split("|")[0]!] ?? type);
  if (raw.staff) type.push("Staff");
  else if (raw.wondrous) type.push("Wondrous Item");
  const rarity = text(raw.rarity ?? record.facets.rarity);
  const attunement = raw.reqAttune ?? record.facets.reqAttune;
  const restriction = typeof attunement === "string" && attunement !== "optional" ? " " + attunement : "";
  const value = raw.value ?? record.facets.valueCp;
  const weight = raw.weight ?? record.facets.weightLb;
  const denomination = typeof value === "number" && value % 100 === 0 ? [100, "gp"] as const
    : typeof value === "number" && value % 10 === 0 ? [10, "sp"] as const : [1, "cp"] as const;
  return {
    subtitle: join([join([...new Set(type)], " / "), rarity && rarity !== "none" && rarity !== "unknown" ? rarity : ""])
      + (attunement ? (attunement === "optional" ? " (attunement optional)" : " (requires attunement" + restriction + ")") : ""),
    details: [
      ["Value", typeof value === "number" ? (value / denomination[0]).toLocaleString("en-US") + " " + denomination[1] : text(value)],
      ["Weight", text(weight) ? text(weight) + " lb." : ""],
    ],
  };
}

export function BookEntry({ record, ...options }: { record: BookRecord } & RenderOptions): JSX.Element {
  const raw = object(record.raw);
  if (record.kind === "creature") {
    return <CreatureStatBlock creature={{ name: record.name, ...raw }} {...options} />;
  }
  const { subtitle, details } = record.kind === "item" ? itemDetails(record, raw)
    : record.kind === "spell" ? spellDetails(record, raw) : { subtitle: "", details: [] };
  const entries = record.kind === "table"
    ? { ...raw, type: raw.type ?? (raw.tables ? "tableGroup" : "table") }
    : raw.entries ?? raw.entry;
  return <article className="r5e r5e-book">
    <header>
      <h2><Inline value={record.name} {...options} /></h2>
      {subtitle && <p className="r5e-subtitle"><Inline value={subtitle} {...options} /></p>}
    </header>
    {details.some(([, value]) => value) && <dl className="r5e-stats">{details.map(([label, value]) =>
      value && <div key={label}><dt>{label}</dt>{" "}<dd><Inline value={value} {...options} /></dd></div>)}</dl>}
    <Entries entries={entries} {...options} />
    {record.kind === "spell" && raw.entriesHigherLevel != null && <Entries entries={raw.entriesHigherLevel} {...options} />}
  </article>;
}
