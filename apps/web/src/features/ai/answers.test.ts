import { expect, it } from "vitest";
import { parseAnswer } from "./prompts.js";

it("extracts a fenced object from surrounding text", () => {
  const text = 'Here it is.\n```json\n{"name":"Ferry Guide","quirk":"Hums {quietly}","opening":"Ignored"}\n```\nEnjoy!';
  expect(parseAnswer(text, "npc")).toEqual({ answer: { name: "Ferry Guide", quirk: "Hums {quietly}" } });
});

it("reports a missing name separately from invalid JSON", () => {
  expect(parseAnswer('{"summary":"No name"}', "scene")).toEqual({ error: "name" });
  expect(parseAnswer('{"name":}', "location")).toEqual({ error: "invalid" });
});
