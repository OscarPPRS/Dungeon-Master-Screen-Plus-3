import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { BookRecord } from "@dmsp/shared";
import { BookEntry, CreatureStatBlock, Entries, tagToBookRef } from "./index.js";

// Additional SRD 5.1 mechanics and abridged text, CC BY 4.0, Wizards of the Coast.
const bestiary = JSON.parse(readFileSync(
  new URL("../../data-5e/fixtures/bestiary/bestiary-mm.json", import.meta.url), "utf8",
));
const goblin = {
  ...bestiary.monster[0],
  ac: [{ ac: 15, from: ["{@item leather armor|phb}", "{@item shield|phb}"] }],
  hp: { average: 7, formula: "2d6" },
  speed: { walk: 30 },
  str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8,
  skill: { stealth: "+6" }, senses: ["darkvision 60 ft."], passive: 9,
  languages: ["Common", "Goblin"],
};

describe("Entries", () => {
  it("uses shared refs, tag defaults, display labels and nested formatting", () => {
    expect(tagToBookRef("creature", "Goblin|MM")).toBe("creature/goblin|mm");
    expect(tagToBookRef("item", "Leather Armor")).toBe("item/leather-armor|dmg");
    expect(tagToBookRef("spell", "Magic Missile")).toBe("spell/magic-missile|phb");
    expect(tagToBookRef("variantrule", "Cover|PHB")).toBe("rule/cover|phb");
    expect(tagToBookRef("filter", "Spells|spells")).toBeNull();
    const html = renderToStaticMarkup(<Entries entries="{@b {@creature Goblin||goblins}} and {@condition prone}."
      onRef={vi.fn()} />);
    expect(html).toMatch(/<strong><button[^>]+data-book-ref="creature\/goblin\|mm"[^>]*>goblins<\/button><\/strong>/);
    expect(html).toContain('data-book-ref="condition/prone|phb"');
  });

  it("expands attack tags and exposes roll expressions on buttons", () => {
    const html = renderToStaticMarkup(<Entries onRoll={vi.fn()}
      entries="{@atk mw} {@hit 4} to hit. {@h} 5 ({@damage 1d6+2}) slashing damage. {@dice 2d6} {@d20 -1}" />);
    expect(html).toContain("<em>Melee Weapon Attack:</em>");
    expect(html).toContain("<em>Hit:</em>");
    for (const expression of ["1d20+4", "1d6+2", "2d6", "1d20-1"]) {
      expect(html).toContain('data-roll="' + expression + '"');
    }
    expect(html).toContain("<button");
    expect(html).not.toContain("disabled");
  });

  it("renders table rows, padded roll ranges and a read-aloud inset", () => {
    const html = renderToStaticMarkup(<Entries entries={[
      { type: "table", caption: "Trinkets", colLabels: ["d100", "Trinket"],
        rows: [[{ type: "cell", roll: { exact: 1, pad: true } }, "A mummified goblin hand"]] },
      { type: "insetReadaloud", entries: ["You hurl a mote of fire at a creature or object within range."] },
    ]} />);
    expect(html).toContain("<caption>Trinkets</caption>");
    expect(html).toContain('<th scope="col">d100</th>');
    expect(html).toContain("<td>01</td>");
    expect(html).toContain('<aside class="r5e-inset r5e-readaloud">');
    expect(html).toContain("You hurl a mote of fire");
  });

  it("uses the available reference kinds for embedded creatures and class features", () => {
    const html = renderToStaticMarkup(<Entries entries={[
      { type: "statblock", prop: "monster", name: "Goblin", source: "MM" },
      { type: "statblockInline", statblockType: "monster", statblockData: goblin },
      { type: "refClassFeature", classFeature: "Action Surge|Fighter||2" },
      { type: "refSubclassFeature", subclassFeature: "Improved Critical|Fighter||Champion||3" },
    ]} onRef={vi.fn()} />);
    expect(html.match(/data-book-ref="creature\/goblin\|mm"/g)).toHaveLength(2);
    expect(html).toContain('data-book-ref="class/fighter|phb"');
    expect(html).toContain('data-book-ref="subclass/champion|phb"');
  });

  it("preserves content for unknown entry types and skips empty objects", () => {
    const html = renderToStaticMarkup(<Entries entries={{
      type: "unknown", name: "Cover", entries: [null, {}, "Half cover grants a +2 bonus to AC."],
    }} />);
    expect(html).toContain("<h2>Cover</h2>");
    expect(html).toContain("<p>Half cover grants a +2 bonus to AC.</p>");
  });
});

describe("Book renderers", () => {
  it("renders a 2014 Goblin including numeric stats, equipment refs, and CR XP", () => {
    const html = renderToStaticMarkup(<CreatureStatBlock creature={goblin} />);
    expect(html).toContain("Small humanoid (goblinoid), neutral evil");
    expect(html).toContain("<dt>Armor Class</dt> <dd>15");
    expect(html).toContain('data-book-ref="item/leather-armor|phb"');
    expect(html).toContain("<dt>Hit Points</dt> <dd>7");
    expect(html).toContain('data-roll="2d6"');
    expect(html).toContain("<dt>Challenge</dt> <dd>1/4 (50 XP)</dd>");
    expect(html).toContain("<dt>Proficiency Bonus</dt> <dd>+2</dd>");
    expect(html).toContain("<h3>Actions</h3>");
  });

  it("renders an SRD spell with classes and scaling text", () => {
    const record: BookRecord = {
      ref: "spell/magic-missile|phb", kind: "spell", name: "Magic Missile", source: "PHB", page: null, srd: true,
      facets: { classes: [{ name: "Sorcerer" }, { name: "Wizard" }] },
      raw: {
        level: 1, school: "V", time: [{ number: 1, unit: "action" }],
        range: { type: "point", distance: { type: "feet", amount: 120 } },
        components: { v: true, s: true }, duration: [{ type: "instant" }],
        entries: ["You create three glowing darts of magical force."],
        entriesHigherLevel: [{ type: "entries", name: "At Higher Levels",
          entries: ["The spell creates one more dart for each slot level above 1st."] }],
      },
    };
    const html = renderToStaticMarkup(<BookEntry record={record} />);
    for (const content of ["1st-level evocation", "1 action", "120 feet", "V, S", "Instantaneous",
      "Sorcerer, Wizard", "At Higher Levels", "one more dart"]) expect(html).toContain(content);
  });
});
