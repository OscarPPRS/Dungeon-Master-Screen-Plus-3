import { object } from "./json.js";

const secondPartTags = new Set(["dice", "damage", "scaledice", "scaledamage", "d20", "hit", "dc", "chance"]);

export function stripTags(text: string): string {
  return text.replace(/\{@(\w+)(?:\s+([^{}]*))?\}/g, (tag, type: string, value: string = "") => {
    const [first = "", second, third, fourth] = value.split("|");
    if (type === "link" || type === "filter" || type === "book" || type === "adventure") return first;
    if (type === "scaledice" || type === "scaledamage") return fourth || first;
    if (type === "quickref") return value.split("|")[4] || first;
    return secondPartTags.has(type) ? second || first : third || first;
  });
}

const metadata = new Set([
  "type", "source", "page", "id", "href", "url", "colStyles", "style", "dataCreature",
  "dataObject", "dataTrapHazard", "imageType", "credit", "chapter",
]);

export function entriesToPlainText(entries: unknown): string {
  const segments: string[] = [];
  function visit(value: unknown): void {
    if (typeof value === "string" || typeof value === "number") {
      let text = String(value);
      while (/\{@\w+(?:\s+[^{}]*)?\}/.test(text)) text = stripTags(text);
      segments.push(text);
    } else if (Array.isArray(value)) {
      value.forEach(visit);
    } else {
      for (const [key, child] of Object.entries(object(value) ?? {})) {
        if (!metadata.has(key) && !key.startsWith("_")) visit(child);
      }
    }
  }
  visit(entries);
  return segments.join(" ").replace(/\s+/g, " ").trim();
}
