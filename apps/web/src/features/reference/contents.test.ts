import { expect, it } from "vitest";
import { chapterHeadings } from "./contents.js";

it("lists two heading levels in order, skips unnamed wrappers and repeated names", () => {
  const entries = [
    { type: "section", name: "Order of Play", entries: [
      "Text",
      { type: "entries", name: "Surprise", entries: [{ type: "entries", name: "Too deep", entries: [] }] },
      { type: "entries", entries: [{ type: "entries", name: "Initiative" }] },
    ] },
    { type: "section", name: "Movement", entries: [{ type: "entries", name: "Surprise" }] },
  ];
  expect(chapterHeadings(entries)).toEqual([
    { name: "Order of Play", depth: 0 },
    { name: "Surprise", depth: 1 },
    { name: "Initiative", depth: 1 },
    { name: "Movement", depth: 0 },
  ]);
});
