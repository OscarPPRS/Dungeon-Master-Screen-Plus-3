import { MAX_ENTRIES, MAX_WEIGHT, type TableContent } from "@dmsp/generators";

const bullet = /^[-*+]\s+/;
const numbered = /^(\d+)(?:\s*[-–—]\s*(\d+))?\s*[.):]\s+/;
const range = /^(\d+)\s*[-–—]\s*(\d+)\s+/;

/** "| 1-2 | Rain |" → "1-2. Rain"; any other line only loses its bullet. */
function plainLine(line: string) {
  if (!line.startsWith("|")) return line.replace(bullet, "");
  const [first = "", ...rest] = line.replace(/^\||\|$/g, "").split("|").map(cell => cell.trim());
  return /^\d+(\s*[-–—]\s*\d+)?$/.test(first) ? first + ". " + rest.join(", ") : [first, ...rest].join(", ");
}

const isListed = (line: string) => bullet.test(line) || numbered.test(plainLine(line)) || range.test(plainLine(line));

/** Whether a document has a list worth turning into a table. */
export const hasList = (markdown: string) => markdown.split(/\r?\n/).filter(line => isListed(line.trim())).length > 1;

/**
 * Roll table entries from a document: its list items and numbered rows ("1-3. Goblins" weighs 3), or every line
 * when it has none. Mentions keep only their label.
 */
export function documentEntries(markdown: string): TableContent["entries"] {
  const lines = markdown.split(/\r?\n/).map(line => line.trim())
    .filter(line => line && !/^#{1,6}\s/.test(line) && !/^[-|:\s]+$/.test(line));
  const parsed = lines.map(line => {
    const plain = plainLine(line);
    const match = numbered.exec(plain) ?? range.exec(plain);
    const weight = match?.[2] ? Number(match[2]) - Number(match[1]) + 1 : 1;
    return {
      listed: isListed(line),
      text: plain.slice(match?.[0].length ?? 0).replace(/@\[([^\]]+)\]\([^)]*\)/g, "$1").trim().slice(0, 4000),
      weight: weight >= 1 && weight <= MAX_WEIGHT ? weight : 1,
    };
  }).filter(entry => entry.text);
  const listed = parsed.filter(entry => entry.listed);
  return (listed.length ? listed : parsed).slice(0, MAX_ENTRIES).map(({ text, weight }) => ({ text, weight }));
}
