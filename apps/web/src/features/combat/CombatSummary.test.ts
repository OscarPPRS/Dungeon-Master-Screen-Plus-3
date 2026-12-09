import { describe, expect, it } from "vitest";
import { loadLanguage, setLanguage } from "../../core/i18n.js";
import { summaryText } from "./CombatSummary.js";

describe("combat summary used on screen and in the session log", () => {
  it.each([
    ["en", "1 round", "2 rounds", "7 XP per PC"],
    ["es", "1 asalto", "2 asaltos", "7 PX por PJ"],
  ] as const)("pluralizes rounds in %s", async (language, singular, plural, award) => {
    await loadLanguage(language);
    setLanguage(language);
    try {
      expect(summaryText({ rounds: 1, xp: 14, perPc: 7, defeated: [] })).toContain(singular + " \u00b7");
      expect(summaryText({ rounds: 2, xp: 14, perPc: 7, defeated: [] })).toContain(plural + " \u00b7");
      expect(summaryText({ rounds: 2, xp: 14, perPc: 7, defeated: [] })).toContain(award);
      expect(summaryText({ rounds: 2, xp: 14, perPc: undefined, defeated: [] })).not.toContain(award);
    } finally {
      setLanguage("en");
    }
  });
});
