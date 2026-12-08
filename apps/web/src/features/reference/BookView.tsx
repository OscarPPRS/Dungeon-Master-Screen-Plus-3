import { bookRef, type BookKind, type BookRecord } from "@dmsp/shared";
import type { ReactNode } from "react";
import { t } from "../../core/i18n.js";

type OnRef = (ref: string, label: string) => void;

const referenceTags: Record<string, [BookKind, string]> = {
  action: ["action", "PHB"],
  condition: ["condition", "PHB"],
  creature: ["creature", "MM"],
  disease: ["disease", "DMG"],
  feat: ["feat", "PHB"],
  item: ["item", "DMG"],
  sense: ["sense", "PHB"],
  skill: ["skill", "PHB"],
  spell: ["spell", "PHB"],
  status: ["condition", "PHB"],
};
const customLabels = new Set(["dice", "damage", "d20", "hit", "dc", "chance"]);
const formatting = new Set(["b", "bold", "i", "italic", "u", "s", "sup", "sub", "note"]);

function inline(text: string, onRef: OnRef): ReactNode[] {
  const parts: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(/\{@(\w+)(?:\s+((?:[^{}]|\{@[^{}]*\})*))?\}/g)) {
    const [tag, type = "", value = ""] = match;
    const [name = "", source, display, scaledLabel, quickLabel] = value.split("|");
    const label = (formatting.has(type) ? value : customLabels.has(type) ? source
      : type === "scaledice" || type === "scaledamage" ? scaledLabel
      : type === "quickref" ? quickLabel
      : type === "link" || type === "filter" || type === "book" || type === "adventure" ? name
      : display) || name;
    const target = Object.hasOwn(referenceTags, type) ? referenceTags[type] : undefined;
    parts.push(text.slice(end, match.index));
    if (target && name) {
      const [kind, defaultSource] = target;
      const ref = bookRef(kind, name, source || defaultSource);
      parts.push(<button className="reference-inline" type="button" key={match.index}
        onClick={() => onRef(ref, label)}>{label}</button>);
    } else {
      parts.push(...(label.includes("{@") ? inline(label, onRef).map((part, index) =>
        <span key={`${match.index}-${index}`}>{part}</span>) : [label]));
    }
    end = match.index + tag.length;
  }
  parts.push(text.slice(end));
  return parts;
}

function flatten(value: unknown): string[] {
  if (typeof value === "string" || typeof value === "number") return [String(value)];
  if (Array.isArray(value)) return value.flatMap(flatten);
  if (!value || typeof value !== "object") return [];
  const entry = value as Record<string, unknown>;
  return [entry.name, entry.caption, entry.entry, entry.entries, entry.items, entry.colLabels, entry.rows, entry.row]
    .flatMap(flatten);
}

export function BookView({ record, onRef }: { record: BookRecord; onRef: OnRef }) {
  const raw = record.raw as Record<string, unknown> | null;
  const sections = record.kind === "creature"
    ? [raw?.entries, raw?.trait, raw?.action, raw?.bonus, raw?.reaction, raw?.legendary]
    : [raw?.entries, raw?.entriesHigherLevel];
  const chapters = Array.isArray(raw?.contents) ? raw.contents : [];
  return (
    <article>
      <h2>{record.name}</h2>
      <p className="reference-meta">{t(`reference.kind.${record.kind}`)} · {record.source}</p>
      {chapters.map((chapter, index) => {
        if (typeof chapter?.name !== "string") return null;
        const name = chapter.name;
        return <p key={index}><button type="button" onClick={() => onRef(bookRef("section", name, record.source), name)}>
          {name}
        </button></p>;
      })}
      {flatten(sections).map((text, index) => <p key={index}>{inline(text, onRef)}</p>)}
    </article>
  );
}
