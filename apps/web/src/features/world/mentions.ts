import { extractMentions, formatMention, type Entity } from "@dmsp/shared";
import type { Link, Root } from "mdast";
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
  const label = entity.name.replace(/[[\]\\\r\n]/g, "").trim() || entity.id;
  const mention = formatMention(label, { kind: "entity", id: entity.id });
  const suffix = body.slice(range.end);
  const added = suffix && /^[\s.,;:!?)]/.test(suffix) ? mention : mention + " ";
  return { body: body.slice(0, range.start) + added + suffix, caret: range.start + added.length };
}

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
          const mention = original.startsWith("@[") && text.value.endsWith("@") && extractMentions(original)[0];
          if (mention) {
            const link = node as Link;
            const target = mention.target;
            text.value = text.value.slice(0, -1);
            link.url = target.kind === "entity"
              ? worldUrl(campaignId, target.id, table)
              : (table ? "/table" : "/manage") + "/reference?ref=" + encodeURIComponent(target.ref);
            link.children = [{ type: "text", value: mention.label }];
            link.data = { hProperties: { className: ["world-chip"] } };
          }
        }
        if ("children" in node) visit(node as Parent);
      }
    }
    visit(tree);
  };
}
