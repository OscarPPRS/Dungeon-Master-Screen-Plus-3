import { expect, it } from "vitest";
import { discoveries } from "./discoveries.js";

it("keeps the ids stored in existing sessions", () => {
  expect(discoveries("- The gate opens at dawn\n\n* [x] Hidden gate\r\n+ Hidden gate\nPlain line — ñ")).toEqual([
    { text: "The gate opens at dawn", id: "discovery-41ae8313-1" },
    { text: "Hidden gate", id: "discovery-2ff6c9ac-1" },
    { text: "Hidden gate", id: "discovery-2ff6c9ac-2" },
    { text: "Plain line — ñ", id: "discovery-7c8435d8-1" },
  ]);
});
