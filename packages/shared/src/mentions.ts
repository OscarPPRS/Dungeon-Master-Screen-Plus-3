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
