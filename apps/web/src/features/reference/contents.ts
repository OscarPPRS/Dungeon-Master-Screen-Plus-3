export type ChapterHeading = { name: string; depth: number };

/** Top-level and second-level headings of a chapter in reading order, each name once. */
export function chapterHeadings(value: unknown, maxDepth = 1): ChapterHeading[] {
  const seen = new Set<string>();
  const headings: ChapterHeading[] = [];
  function visit(node: unknown, depth: number) {
    if (depth > maxDepth || !node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child, depth);
      return;
    }
    const entry = node as Record<string, unknown>;
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    if (name && !seen.has(name)) {
      seen.add(name);
      headings.push({ name, depth });
    }
    visit(entry.entries ?? entry.items, name ? depth + 1 : depth);
  }
  visit(value, 0);
  return headings;
}
