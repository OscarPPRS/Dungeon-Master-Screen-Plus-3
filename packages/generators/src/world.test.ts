import { DEFAULT_ZONE_PROFILE } from "@dmsp/shared";
import { expect, it } from "vitest";
import { generateWorldDraft, WorldDraft } from "./world.js";

it("uses affordable catalogue references when available and excludes invalid prices", () => {
  const entries = [
    { ref: "item/wire-spool|test", name: "Wire spool", facets: { valueCp: 95 } },
    { ref: "item/fancy-tongs|test", name: "Fancy tongs", facets: { valueCp: 101 } },
    { ref: "item/clay-chalk|test", name: "Clay chalk", facets: { valueCp: 3.5 } },
  ];
  const preview = generateWorldDraft("shop", null, { ...DEFAULT_ZONE_PROFILE, wealth: "poor" },
    [], undefined, entries, () => 1);
  expect(WorldDraft.parse(preview.draft)).toMatchObject({
    type: "shop", data: { wealth: "poor", inventory: [{ ref: entries[0]!.ref, name: "Wire spool", priceCp: 95 }] },
  });
});
