import { expect, test } from "vitest";
import { documentEntries, hasList } from "./from-document.js";

test("takes the list items of a document and ignores the prose around them", () => {
  expect(documentEntries("# Rumours\n\nHeard at the inn:\n\n- The well is dry\n- @[Mara](entity:123) owes money\n"))
    .toEqual([{ text: "The well is dry", weight: 1 }, { text: "Mara owes money", weight: 1 }]);
});

test("turns numbered ranges into weights, in lists and in Markdown tables", () => {
  expect(documentEntries("1-3. Goblins\n4. A troll")).toEqual([{ text: "Goblins", weight: 3 }, { text: "A troll", weight: 1 }]);
  expect(documentEntries("| d6 | Result |\n|---|---|\n| 1–2 | Rain |\n| 3 | Fog |"))
    .toEqual([{ text: "Rain", weight: 2 }, { text: "Fog", weight: 1 }]);
});

test("uses every line when nothing is listed, without eating leading amounts", () => {
  expect(documentEntries("3 goblins\nAn old shrine")).toEqual([{ text: "3 goblins", weight: 1 }, { text: "An old shrine", weight: 1 }]);
});

test("only offers a table for documents with a list", () => {
  expect(hasList("- Rain\n- Fog")).toBe(true);
  expect(hasList("A letter.\n\nSigned, the villain.")).toBe(false);
});
