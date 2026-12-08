import { describe, expect, it, vi } from "vitest";
import { Entity } from "@dmsp/shared";
import { copyPrompt, preparePrompt, selectedContext, type PromptTemplate } from "./prompts.js";

const campaignId = "00000000-0000-4000-8000-000000000001";
const otherCampaign = "00000000-0000-4000-8000-000000000002";
const date = "2026-01-01T00:00:00.000Z";
const npc = Entity.parse({
  id: "00000000-0000-4000-8000-000000000003",
  campaignId, name: "Ash Fenwright", summary: "Repairs lanterns at the ferry.",
  body: "Hides a key for @[Moss Ferry](entity:00000000-0000-4000-8000-000000000004).",
  type: "npc", data: { motivation: "Find the missing ferryman." },
  createdAt: date, updatedAt: date, version: 1, deletedAt: null,
});
const location = Entity.parse({
  id: "00000000-0000-4000-8000-000000000004",
  campaignId, name: "Moss Ferry", summary: "The ferry runs at dusk.",
  type: "location", data: { kind: "landmark" },
  createdAt: date, updatedAt: date, version: 1, deletedAt: null,
});

describe("campaign prompts", () => {
  it.each<[PromptTemplate, string]>([
    ["npc", "motivation"],
    ["location", "read aloud"],
    ["scene", "meaningful choice"],
  ])("prepares a %s prompt without requiring campaign context", (template, expected) => {
    const text = preparePrompt(template, "  Keep it short.  ", []);
    expect(text).toContain(expected);
    expect(text).toContain("DM request:\nKeep it short.");
    expect(text).not.toContain("campaign details");
  });

  it("includes selected names and summaries, with notes as a separate opt-in", () => {
    const entries = [npc, location];
    const withoutNotes = preparePrompt("scene", "", selectedContext(entries, new Map([[npc.id, false]]), campaignId));
    expect(withoutNotes).toContain("Ash Fenwright (npc)\nRepairs lanterns at the ferry.");
    expect(withoutNotes).not.toContain("Hides a key");
    expect(withoutNotes).not.toContain("Moss Ferry");
    expect(withoutNotes).not.toContain("Find the missing ferryman");

    const withNotes = preparePrompt("scene", "", selectedContext(entries, new Map([[npc.id, true]]), campaignId));
    expect(withNotes).toContain("Hides a key for Moss Ferry.");
    expect(withNotes).not.toContain(location.summary);
    expect(withNotes).not.toContain(location.id);
  });

  it("excludes deleted and other-campaign entries even if their IDs are selected", () => {
    const selection = new Map([[npc.id, true], [location.id, true]]);
    expect(selectedContext([
      { ...npc, deletedAt: date },
      { ...location, campaignId: otherCampaign },
    ], selection, campaignId)).toEqual([]);
  });
});

describe("copying a draft", () => {
  it("copies the exact edited text", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const edited = " My edited prompt.\n\n";
    await expect(copyPrompt(edited, { writeText })).resolves.toBe("copied");
    expect(writeText.mock.calls).toEqual([[edited]]);
  });

  it("requests manual copying when clipboard access is absent or denied", async () => {
    await expect(copyPrompt("Edited")).resolves.toBe("manual");
    const writeText = vi.fn().mockRejectedValue(new Error("Access denied"));
    await expect(copyPrompt("Edited", { writeText })).resolves.toBe("manual");
  });
});
