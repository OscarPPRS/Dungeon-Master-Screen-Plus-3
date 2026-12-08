import { Fragment } from "react";
import { Inline, Reference, tagToBookRef } from "./inline.js";
import type { RenderOptions } from "./inline.js";
import { abilityName, array, object, text } from "./values.js";

type EntryProps = { value: unknown; depth: number; options: RenderOptions; inline?: boolean };

function Heading({ name, depth, options }: { name: string; depth: number; options: RenderOptions }) {
  const HeadingTag = (["h2", "h3", "h4", "h5", "h6"] as const)[Math.min(depth, 4)]!;
  return name ? <HeadingTag><Inline value={name} {...options} /></HeadingTag> : null;
}

function TableCell({ value, depth, options }: EntryProps) {
  const cell = object(value);
  const roll = object(cell.roll);
  const number = (value: unknown) => roll.pad ? text(value).padStart(2, "0").replace(/^100$/, "00") : text(value);
  const range = roll.exact != null ? number(roll.exact)
    : roll.min != null && roll.max != null ? number(roll.min) + "\u2013" + number(roll.max)
    : "";
  return <Entry value={cell.entry ?? (range || value)} depth={depth} options={options} inline />;
}

function Table({ value, options, depth }: { value: Record<string, unknown>; options: RenderOptions; depth: number }) {
  const caption = text(value.caption ?? value.name);
  const columns = array(value.colLabels);
  return <div className="r5e-table-wrap">
    <table>
      {caption && <caption><Inline value={caption} {...options} /></caption>}
      {columns.length > 0 && <thead><tr>{columns.map((column, index) =>
        <th key={index} scope="col"><Entry value={column} depth={depth} options={options} inline /></th>)}</tr></thead>}
      <tbody>{array(value.rows).map((row, index) => <tr key={index}>
        {array(object(row).row ?? row).map((cell, cellIndex) =>
          <td key={cellIndex}><TableCell value={cell} depth={depth} options={options} /></td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

function Entry({ value, options, depth, inline }: EntryProps): JSX.Element | null {
  if (typeof value === "string" || typeof value === "number") {
    const content = <Inline value={String(value)} {...options} />;
    return inline ? content : <p>{content}</p>;
  }
  if (Array.isArray(value)) return <>{value.map((child, index) =>
    <Entry key={index} value={child} depth={depth} options={options} inline={inline} />)}</>;
  if (value == null || typeof value !== "object") return null;
  const entry = object(value);
  const name = text(entry.name);
  const heading = <Heading name={name} depth={depth} options={options} />;
  const children = entry.entries ?? entry.entry;
  const content = <Entry value={children} depth={depth + 1} options={options} />;
  switch (entry.type) {
    case "list": {
      const style = text(entry.style);
      const List = style.includes("list-decimal") ? "ol" : "ul";
      return <>{heading}<List className={style.includes("item-spaced") ? "r5e-spaced" : undefined}>
        {array(entry.items).map((item, index) =>
          <li key={index}><Entry value={item} depth={depth + 1} options={options} inline /></li>)}
      </List></>;
    }
    case "item": case "itemSpaced": case "itemSub": case "itemSpell": {
      const [first, ...rest] = array(children);
      const label = name && <strong><Inline value={name} {...options} />{" "}</strong>;
      if (typeof first === "string" || typeof first === "number" || first == null) {
        return <>{inline ? <>{label}<Inline value={text(first)} {...options} /></>
          : <p>{label}<Inline value={text(first)} {...options} /></p>}
          <Entry value={rest} depth={depth + 1} options={options} /></>;
      }
      return <>{label}{content}</>;
    }
    case "table": return <Table value={entry} depth={depth} options={options} />;
    case "tableGroup": return <>{heading}<Entry value={entry.tables} depth={depth + 1} options={options} /></>;
    case "inset": case "insetReadaloud": case "variant":
      return <aside className={entry.type === "insetReadaloud" ? "r5e-inset r5e-readaloud" : "r5e-inset"}>{heading}{content}</aside>;
    case "quote":
      return <figure className="r5e-quote">
        <blockquote>{content}</blockquote>
        {(text(entry.by) || text(entry.from)) && <figcaption>
          <Inline value={[text(entry.by), text(entry.from)].filter(Boolean).join(", ")} {...options} />
        </figcaption>}
      </figure>;
    case "inline": case "inlineBlock": {
      const line = <Entry value={children} depth={depth} options={options} inline />;
      return entry.type === "inlineBlock" ? <div>{line}</div> : line;
    }
    case "statblock": case "statblockInline": {
      const data = object(entry.statblockData);
      const kind = text(entry.tag ?? entry.prop ?? entry.statblockType);
      const entity = text(data.name ?? entry.name);
      const source = text(data.source ?? entry.source);
      const label = text(entry.displayName) || entity;
      return <Reference refId={tagToBookRef(kind === "monster" ? "creature" : kind, [entity, source].join("|"))}
        label={label} onRef={options.onRef} />;
    }
    case "refClassFeature": case "refSubclassFeature": case "refOptionalfeature": {
      const uid = text(entry.classFeature ?? entry.subclassFeature ?? entry.optionalfeature);
      const [feature = "", className = "", classSource = "", subclassName = "", subclassSource = ""] = uid.split("|");
      const refId = entry.type === "refOptionalfeature" ? tagToBookRef("optfeature", uid)
        : entry.type === "refClassFeature" ? tagToBookRef("class", [className, classSource].join("|"))
        : tagToBookRef("subclass", [subclassName, subclassSource || classSource].join("|"));
      return <Reference refId={refId} label={name || feature} onRef={options.onRef} />;
    }
    case "image": {
      const caption = text(entry.title ?? entry.caption);
      return caption ? <figure className="r5e-muted"><figcaption><Inline value={caption} {...options} /></figcaption></figure> : null;
    }
    case "hr": return <hr />;
    case "abilityDc": case "abilityAttackMod": {
      const isDc = entry.type === "abilityDc";
      const attributes = array(entry.attributes).map(value => abilityName(text(value))).filter(Boolean).join(" or ");
      return <p className="r5e-formula"><strong>{name || (isDc ? "Save DC" : "Attack modifier")}</strong>
        {" = "}{isDc && "8 + "}your proficiency bonus + your {attributes || "ability"} modifier</p>;
    }
    default:
      return <Fragment>{heading}{content}</Fragment>;
  }
}

export function Entries({ entries, ...options }: { entries: unknown } & RenderOptions): JSX.Element {
  return <div className="r5e r5e-entries"><Entry value={entries} depth={0} options={options} /></div>;
}
