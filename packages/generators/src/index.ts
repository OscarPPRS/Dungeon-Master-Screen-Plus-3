import { SyncFields } from "@dmsp/shared";
import { z } from "zod";

export const MAX_WEIGHT = 1_000_000;
export const MAX_ENTRIES = 1000;

export const TableEntry = z.object({
  text: z.string().trim().min(1).max(4000),
  weight: z.number().int().min(1).max(MAX_WEIGHT),
});
export type TableEntry = z.infer<typeof TableEntry>;

export const TableContent = z.object({
  name: z.string().trim().min(1).max(200),
  entries: z.array(TableEntry).min(1).max(MAX_ENTRIES),
});
export type TableContent = z.infer<typeof TableContent>;

export const RandomTable = SyncFields.merge(TableContent).extend({
  campaignId: SyncFields.shape.id.nullable(),
});
export type RandomTable = z.infer<typeof RandomTable>;

export interface WeightedRoll<T> {
  entry: T;
  index: number;
  roll: number;
  totalWeight: number;
  range: [first: number, last: number];
}

/** Draw from contiguous, inclusive, 1-based ranges in table order. */
export function rollWeighted<T extends { weight: number }>(
  entries: readonly T[],
  draw: (totalWeight: number) => number,
): WeightedRoll<T> {
  let totalWeight = 0;
  for (const { weight } of entries) {
    if (!Number.isSafeInteger(weight) || weight < 1) throw new RangeError("Weights must be positive safe integers");
    totalWeight += weight;
  }
  if (!Number.isSafeInteger(totalWeight) || totalWeight === 0) throw new RangeError("Invalid total weight");

  const roll = draw(totalWeight);
  if (!Number.isSafeInteger(roll) || roll < 1 || roll > totalWeight) {
    throw new RangeError("Roll must be an integer within the table weight");
  }

  let first = 1;
  for (const [index, entry] of entries.entries()) {
    const last = first + (entry.weight - 1);
    if (roll <= last) return { entry, index, roll, totalWeight, range: [first, last] };
    first = last + 1;
  }
  throw new RangeError("Roll did not match a table entry");
}

export type ReferenceStep = { name: string; roll: number };
export type ReferenceIssue = "missing" | "cycle" | "depth" | "limit";
export type TableRoll = WeightedRoll<TableEntry> & {
  tableId: string;
  version: number;
  references?: ReferenceStep[];
  issues?: ReferenceIssue[];
};

export function tableRanges(entries: readonly { weight: number }[]) {
  let total = 0;
  const ranges = entries.map(({ weight }) => {
    const first = total + 1;
    total += Number.isSafeInteger(weight) && weight > 0 ? weight : 0;
    return [first, total] as const;
  });
  return { ranges, total };
}

export const tableNameKey = (name: string) => name.trim().normalize("NFC").toLowerCase();
export const tableDie = (total: number) => [4, 6, 8, 10, 12, 20, 100].includes(total) ? `d${total}` : `1–${total}`;

export function rollTable(
  table: RandomTable, find: (name: string) => RandomTable | undefined, draw: (total: number) => number,
  rootDraw = draw,
): TableRoll {
  const root = rollWeighted(table.entries, rootDraw);
  const references: ReferenceStep[] = [];
  const issues = new Set<ReferenceIssue>();
  const path = new Set([table.id]);

  function expand(text: string, depth: number): string {
    return text.replace(/\[\[([^\[\]\r\n]+)\]\]/g, (token, name: string) => {
      const target = find(name);
      const issue = !target ? "missing" : path.has(target.id) ? "cycle"
        : depth >= 5 ? "depth" : references.length >= 32 ? "limit" : undefined;
      if (issue) issues.add(issue);
      if (issue || !target) return token;
      const result = rollWeighted(target.entries, draw);
      references.push({ name: target.name, roll: result.roll });
      path.add(target.id);
      const expanded = expand(result.entry.text, depth + 1);
      path.delete(target.id);
      return expanded;
    });
  }

  return {
    ...root, entry: { ...root.entry, text: expand(root.entry.text, 0) },
    tableId: table.id, version: table.version,
    ...(references.length && { references }),
    ...(issues.size && { issues: [...issues] }),
  };
}
export * from "./encounters.js";
export * from "./world.js";
export * from "./travel.js";
