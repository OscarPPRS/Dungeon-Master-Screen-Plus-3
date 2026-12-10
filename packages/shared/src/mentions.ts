/**
 * Mention syntax inside Markdown bodies:
 *   @[Leira](entity:3f2a…)            -> a campaign entity
 *   @[Goblin](5e:creature/goblin|mm)  -> book content (see data5e.ts BookRef)
 * The server re-extracts mentions on every save to maintain the backlinks table.
 */
export type MentionTarget =
  | { kind: "entity"; id: string }
  | { kind: "book"; ref: string };

export interface Mention {
  label: string;
  target: MentionTarget;
}

const MENTION_RE = /@\[([^\]]+)\]\((entity|5e):([^)\s]+)\)/g;

export function extractMentions(body: string): Mention[] {
  const out: Mention[] = [];
  for (const m of body.matchAll(MENTION_RE)) {
    const [, label = "", scheme, value = ""] = m;
    out.push({
      label,
      target: scheme === "entity" ? { kind: "entity", id: value } : { kind: "book", ref: value },
    });
  }
  return out;
}

export function formatMention(label: string, target: MentionTarget): string {
  const safe = label.replace(/[[\]]/g, "");
  return target.kind === "entity" ? `@[${safe}](entity:${target.id})` : `@[${safe}](5e:${target.ref})`;
}

/**
 * Roll-table embeds in Markdown bodies, written like a mention with the `table:` scheme:
 *   @[Wilderness weather](table:3f2a…)  -> a custom random table (features/tables), rendered as a roll button.
 * They are not mentions: no backlinks are stored for them.
 */
export interface TableEmbed {
  label: string;
  tableId: string;
  /** Offset of the leading `@` in the body. */
  index: number;
}

const TABLE_EMBED_RE = /@\[([^\]\r\n]+)\]\(table:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;

export function extractTableEmbeds(body: string): TableEmbed[] {
  return [...body.matchAll(TABLE_EMBED_RE)].map(match => ({
    label: match[1]!, tableId: match[2]!.toLowerCase(), index: match.index,
  }));
}

export function formatTableEmbed(label: string, tableId: string): string {
  const safe = label.replace(/[[\]\r\n]/g, "").trim() || "table";
  return `@[${safe}](table:${tableId})`;
}

/**
 * Prepared-combat links in Markdown bodies, written like a mention with the `combat:` scheme:
 *   @[Ambush at the ford](combat:3f2a…)  -> a combat (features/combat), rendered as a link that opens it.
 * They are not mentions: no backlinks are stored for them.
 */
export interface CombatLink {
  label: string;
  combatId: string;
  /** Offset of the leading `@` in the body. */
  index: number;
}

const COMBAT_LINK_RE = /@\[([^\]\r\n]+)\]\(combat:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;

export function extractCombatLinks(body: string): CombatLink[] {
  return [...body.matchAll(COMBAT_LINK_RE)].map(match => ({
    label: match[1]!, combatId: match[2]!.toLowerCase(), index: match.index,
  }));
}

export function formatCombatLink(label: string, combatId: string): string {
  const safe = label.replace(/[[\]\r\n]/g, "").trim() || "combat";
  return `@[${safe}](combat:${combatId})`;
}

/** Ids of campaign entities mentioned in a body, in first-appearance order, without repeats. */
export function mentionedEntityIds(body: string): string[] {
  return [...new Set(extractMentions(body).flatMap(mention => mention.target.kind === "entity" ? [mention.target.id] : []))];
}
