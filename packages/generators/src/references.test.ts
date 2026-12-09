import { expect, it } from "vitest";
import { rollTable, tableRanges, type RandomTable } from "./index.js";

const table = (name: string, text: string): RandomTable => ({
  id: name, name, campaignId: null, version: 0,
  createdAt: "", updatedAt: "", deletedAt: null, entries: [{ weight: 1, text }],
});

it("expands nested references and preserves a cyclic token with a diagnostic", () => {
  const weather = table("Weather", "Weather turns: [[Desert]]");
  const desert = table("Desert", "Sandstorm [[Weather]]");
  const result = rollTable(weather, name => [weather, desert].find(row => row.name === name), () => 1);
  expect(result.entry.text).toBe("Weather turns: Sandstorm [[Weather]]");
  expect(result.references).toEqual([{ name: "Desert", roll: 1 }]);
  expect(result.issues).toEqual(["cycle"]);
});

it("caps reference depth at five and distinguishes missing references", () => {
  const tables = Array.from({ length: 7 }, (_, index) => table(String(index), `[[${index + 1}]]`));
  const result = rollTable(tables[0]!, name => tables[Number(name)], () => 1);
  expect(result.entry.text).toBe("[[6]]");
  expect(result.references).toHaveLength(5);
  expect(result.issues).toEqual(["depth"]);
  expect(rollTable(tables[0]!, () => undefined, () => 1).issues).toEqual(["missing"]);
});

it("computes contiguous inclusive ranges in display order", () => {
  expect(tableRanges([{ weight: 8 }, { weight: 2 }, { weight: 10 }]))
    .toEqual({ ranges: [[1, 8], [9, 10], [11, 20]], total: 20 });
});
