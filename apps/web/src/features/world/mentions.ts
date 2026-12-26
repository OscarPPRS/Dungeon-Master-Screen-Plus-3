import { extractCombatLinks, extractTableEmbeds, formatMention, splitMentions, type Entity } from "@dmsp/shared";
import { tagToBookRef } from "@dmsp/render-5e";
import type { Link, Root, Text } from "mdast";
import type { Parent } from "unist";
import { worldUrl } from "./requests.js";

export function mentionQuery(body: string, start: number, end = start) {
  if (start !== end) return null;
  const match = /(?:^|[\s(])@([^@\[\]\n]{0,80})$/.exec(body.slice(0, start));
  if (!match) return null;
  const query = match[1]!;
  return { start: start - query.length - 1, end: start, query: query.trim() };
}

export function insertMention(body: string, range: { start: number; end: number }, entity: Pick<Entity, "id" | "name">) {
  return insertLink(body, range, formatMention(entity.name, { kind: "entity", id: entity.id }));
}

/** Book mention `@[Fireball](5e:spell/fireball|phb)` for a book search result. */
export function insertBookMention(body: string, range: { start: number; end: number }, book: { ref: string; name: string }) {
  return insertLink(body, range, formatMention(book.name, { kind: "book", ref: book.ref }));
}

/** Replaces the `@query` range with a ready-made mention or link, adding a space unless punctuation follows. */
export function insertLink(body: string, range: { start: number; end: number }, mention: string) {
  const suffix = body.slice(range.end);
  const added = suffix && /^[\s.,;:!?)]/.test(suffix) ? mention : mention + " ";
  return { body: body.slice(0, range.start) + added + suffix, caret: range.start + added.length };
}

/** The text without one uploaded image, for readers that already show it as the entry's cover. */
export const withoutImage = (body: string, assetId?: string | null) =>
  assetId ? body.replace(new RegExp(`!\\[[^\\]]*\\]\\([^)\\s]*/assets/${assetId}[^)]*\\)`, "g"), "") : body;

/** Roll-table embeds `@[Label](table:<uuid>)` become links to this fragment, rendered as roll buttons. */
export const tableRollHref = (tableId: string) => "#roll-table-" + tableId;

/** Prepared combat link `@[Label](combat:<uuid>)`: opens the combat tracker with that encounter selected. */
export const combatUrl = (campaignId: string, combatId: string, table = false, start = false) =>
  (table ? "/table/combat?" : "/manage/combat?") +
  new URLSearchParams({ campaign: campaignId, encounter: combatId, ...(start && { start: "1" }) });

/** Book reference URL; MarkdownPreview opens these in a sheet instead of leaving the page. */
export const referenceUrl = (ref: string, table = false) =>
  (table ? "/table" : "/manage") + "/reference?ref=" + encodeURIComponent(ref);

export function remarkMentions(campaignId: string, table = false) {
  return (tree: Root, file: { value: unknown }) => {
    const source = String(file.value);
    function visit(parent: Parent) {
      for (const [index, node] of parent.children.entries()) {
        const previous = parent.children[index - 1];
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if (node.type === "link" && previous?.type === "text" && start && end) {
          const text = previous as import("mdast").Text;
          const original = source.slice(start - 1, end);
          // Only when the mention is the whole link, not a part of it.
          const [part, ...rest] = original.startsWith("@[") && text.value.endsWith("@") ? splitMentions(original) : [];
          const mention = typeof part === "object" && !rest.length && part;
          const embed = !mention && original.startsWith("@[") && text.value.endsWith("@") && extractTableEmbeds(original)[0];
          const combat = !mention && !embed && original.startsWith("@[") && text.value.endsWith("@") && extractCombatLinks(original)[0];
          if (combat && combat.index === 0) {
            const link = node as Link;
            text.value = text.value.slice(0, -1);
            link.url = combatUrl(campaignId, combat.combatId, table);
            link.children = [{ type: "text", value: combat.label }];
            link.data = { hProperties: { className: ["world-chip", "world-combat"] } };
          }
          if (embed && embed.index === 0) {
            // Rendered by MarkdownPreview as a roll button (see tableRollHref).
            const link = node as Link;
            text.value = text.value.slice(0, -1);
            link.url = tableRollHref(embed.tableId);
            link.children = [{ type: "text", value: embed.label }];
            link.data = { hProperties: { className: ["world-roll"] } };
          }
          if (mention) {
            const link = node as Link;
            const target = mention.target;
            text.value = text.value.slice(0, -1);
            link.url = target.kind === "entity"
              ? worldUrl(campaignId, target.id, table)
              : referenceUrl(target.ref, table);
            link.children = [{ type: "text", value: mention.label }];
            link.data = { hProperties: { className: ["world-chip"] } };
          }
        }
        if ("children" in node) visit(node as Parent);
      }
    }
    visit(tree);

    function renderBookTags(parent: Parent) {
      parent.children = parent.children.flatMap(node => {
        if (node.type !== "text") {
          if ("children" in node && node.type !== "link" && node.type !== "linkReference") renderBookTags(node as Parent);
          return [node];
        }
        const { value } = node as Text;
        const parts: (Text | Link)[] = [];
        let offset = 0;
        for (const match of value.matchAll(/\{@([a-z]+) ([^{}]+)\}/gi)) {
          const [, tag, payload] = match;
          const ref = tagToBookRef(tag!, payload!);
          if (match.index > offset) parts.push({ type: "text", value: value.slice(offset, match.index) });
          const [name = "", second, display] = payload!.split("|");
          if (ref) parts.push({ type: "link", url: referenceUrl(ref, table),
            children: [{ type: "text", value: display || name }], data: { hProperties: { className: ["world-chip"] } } });
          // Formatting and dice tags have no book record: keep their readable text.
          else parts.push({ type: "text", value: tag!.toLowerCase() === "dc" ? "DC " + name
            : ["dice", "damage", "hit", "d20", "chance"].includes(tag!.toLowerCase()) && second ? second : name });
          offset = match.index + match[0].length;
        }
        if (!offset) return [node];
        if (offset < value.length) parts.push({ type: "text", value: value.slice(offset) });
        return parts;
      });
    }
    renderBookTags(tree);
  };
}
