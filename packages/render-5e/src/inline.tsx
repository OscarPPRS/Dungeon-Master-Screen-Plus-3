import { bookRef } from "@dmsp/shared";
import type { BookKind } from "@dmsp/shared";
import { Fragment } from "react";
import type { ReactNode } from "react";
import { signed } from "./values.js";

export interface RenderOptions {
  onRef?: (ref: string, label: string) => void;
  onRoll?: (expression: string, label?: string, context?: RollContext) => void;
  rollEntry?: string;
  attackDamage?: string;
}

type RollContext = { entry?: string; kind?: "attack" | "damage"; damage?: string };

const references: Record<string, [BookKind, string]> = {
  creature: ["creature", "MM"], item: ["item", "DMG"], spell: ["spell", "PHB"],
  condition: ["condition", "PHB"], disease: ["disease", "PHB"], status: ["condition", "PHB"],
  action: ["action", "PHB"], sense: ["sense", "PHB"], skill: ["skill", "PHB"],
  variantrule: ["rule", "DMG"], race: ["race", "PHB"], background: ["background", "PHB"],
  feat: ["feat", "PHB"], optfeature: ["optionalfeature", "PHB"], deity: ["deity", "PHB"],
  language: ["language", "PHB"], trap: ["trap", "DMG"], hazard: ["hazard", "DMG"],
  table: ["table", "DMG"], book: ["book", "PHB"], adventure: ["adventure", "DMG"],
  class: ["class", "PHB"], subclass: ["subclass", "PHB"], optionalfeature: ["optionalfeature", "PHB"],
};

function splitParts(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    if (value.startsWith("{@", i)) depth++;
    else if (value[i] === "}" && depth) depth--;
    else if (value[i] === "|" && !depth && value[i - 1] !== "\\") {
      parts.push(value.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(value.slice(start));
  return parts;
}

function referenceParts(tag: string, value: string): string[] {
  const [name = "", source = "", display = "", extra = ""] = splitParts(value);
  // 5e.tools deity UIDs include a pantheon before the source. Also accept
  // the common three-field form when the second field looks like a source ID.
  if (tag === "deity" && !/^[A-Z0-9]+$/i.test(source)) return [name, display, extra];
  if (tag === "deity" && ["faerunian", "greyhawk", "dragonlance", "eberron", "forgotten realms",
    "dawn war", "celtic", "greek", "egyptian", "norse", "nonhuman"].includes(source.toLowerCase())) {
    return [name, display, extra];
  }
  return [name, source, tag === "book" || tag === "adventure" ? "" : display];
}

export function tagToBookRef(tag: string, text: string): string | null {
  const key = tag.toLowerCase().replace(/^@/, "");
  const target = Object.hasOwn(references, key) ? references[key] : undefined;
  if (!target) return null;
  const [name = "", source = ""] = referenceParts(key, text);
  const ref = bookRef(target[0], name.trim(), source.trim() || target[1]);
  return ref.includes("/|") ? null : ref;
}

export function Reference({ refId, label, onRef }: {
  refId: string | null; label: string; onRef?: RenderOptions["onRef"];
}): JSX.Element {
  return refId && onRef
    ? <button className="r5e-ref" type="button" data-book-ref={refId} onClick={() => onRef(refId, label)}>{label}</button>
    : <span className={refId ? "r5e-ref" : undefined} data-book-ref={refId ?? undefined}>{label}</span>;
}

function Roll({ expression, label, rollLabel, onRoll, context }: {
  expression: string; label: string; rollLabel?: string; onRoll?: RenderOptions["onRoll"]; context?: RollContext;
}): JSX.Element {
  return <button type="button" className="r5e-roll" data-roll={expression} disabled={!onRoll}
    onClick={() => context ? onRoll?.(expression, rollLabel || label, context) : onRoll?.(expression, rollLabel || label)}>{label}</button>;
}

function attack(value: string, isRoll: boolean): string {
  const groups = value.toLowerCase().split(",").map(group => group.trim()).filter(Boolean);
  const seen = new Set<string>();
  const labels = groups.reverse().map(group => {
    const keys = new Set([...group].filter(key => !seen.has(key)));
    for (const key of group) seen.add(key);
    const reach = [["m", "Melee"], ["r", "Ranged"], ["g", "Magical"], ["a", "Area"]]
      .find(([key]) => keys.has(key!))?.[1];
    const method = [["w", "Weapon"], ["s", "Spell"], ["p", "Power"]]
      .find(([key]) => keys.has(key!))?.[1];
    return [reach, method].filter(Boolean).join(" ");
  }).reverse().filter(Boolean);
  return [...(labels.length ? [labels.join(" or ")] : []), isRoll ? "Attack Roll:" : "Attack:"].join(" ");
}

function renderTag(tag: string, value: string, options: RenderOptions): ReactNode {
  const [first = "", second = "", third = "", , fifth = ""] = splitParts(value);
  const context = (kind?: RollContext["kind"]): RollContext | undefined => options.rollEntry
    ? { entry: options.rollEntry, kind, damage: kind === "attack" ? options.attackDamage : undefined }
    : undefined;
  const inline = (part = value) => <Inline value={part} {...options} />;
  switch (tag) {
    case "b": case "bold": return <strong>{inline()}</strong>;
    case "i": case "italic": return <em>{inline()}</em>;
    case "note": return <em className="r5e-muted">{inline()}</em>;
    case "u": return <u>{inline()}</u>;
    case "s": return <s>{inline()}</s>;
    case "sup": return <sup>{inline()}</sup>;
    case "sub": return <sub>{inline()}</sub>;
    case "code": return <code>{value}</code>;
    case "color": case "filter": case "5etools": case "link": return inline(first);
    case "dc": return <>DC {inline(second || first)}</>;
    case "atk": case "atkr": return <em>{attack(first, tag === "atkr")}</em>;
    case "h": return <><em>Hit:</em>{" "}</>;
    case "m": return <><em>Miss:</em>{" "}</>;
    case "hit": case "d20": {
      const modifier = /^[+-]?\d+$/.test(first.trim()) ? signed(Number(first)) : first;
      const expression = "1d20" + (modifier.startsWith("-") || modifier.startsWith("+") ? "" : "+") + modifier;
      return <Roll expression={expression} label={second || modifier} rollLabel={third} context={context("attack")} onRoll={options.onRoll} />;
    }
    case "dice": case "damage":
      return <Roll expression={first} label={second || first.replaceAll(";", "/")} rollLabel={third} context={context(tag === "damage" ? "damage" : undefined)} onRoll={options.onRoll} />;
    case "scaledice": case "scaledamage":
      return <Roll expression={first} label={fifth || third || first} onRoll={options.onRoll} />;
    case "chance": return <Roll expression="1d100" label={second || first + "%"} rollLabel={third} onRoll={options.onRoll} />;
    case "recharge": {
      const minimum = first || "6";
      const label = "Recharge " + (minimum === "6" ? minimum : minimum + "\u20136");
      const roll = <Roll expression="1d6" label={label} onRoll={options.onRoll} />;
      return second.includes("m") ? roll : <>({roll})</>;
    }
    default: {
      const ref = tagToBookRef(tag, value);
      const label = referenceParts(tag, value)[2] || first;
      return ref ? <Reference refId={ref} label={label} onRef={options.onRef} /> : inline(first);
    }
  }
}

export function Inline({ value, ...options }: { value: string } & RenderOptions): JSX.Element {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  while (cursor < value.length) {
    const start = value.indexOf("{@", cursor);
    if (start < 0) break;
    let depth = 1;
    let end = start + 2;
    for (; end < value.length; end++) {
      if (value.startsWith("{@", end)) depth++;
      else if (value[end] === "}" && --depth === 0) break;
    }
    if (depth) break;
    nodes.push(value.slice(cursor, start));
    const token = value.slice(start + 2, end);
    const match = /^(\w+)(?:\s+([\s\S]*))?$/.exec(token);
    nodes.push(<Fragment key={start}>{match?.[1]
      ? renderTag(match[1].toLowerCase(), match[2] ?? "", options)
      : value.slice(start, end + 1)}</Fragment>);
    cursor = end + 1;
  }
  return <>{nodes}{value.slice(cursor)}</>;
}
