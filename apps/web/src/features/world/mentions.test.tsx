import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import { describe, expect, it } from "vitest";
import { insertBookMention, insertMention, mentionQuery, remarkMentions, withoutImage } from "./mentions.js";

const entity = { id: "c0624497-412b-4b9e-88d5-977caf690a13", name: "Silver Coast" };

describe("withoutImage", () => {
  it("drops only the entry's own cover from its notes", () => {
    const image = (id: string) => `![map](/api/v1/campaigns/c1/assets/${id})`;
    expect(withoutImage(`## Look\n\n${image("a1")}\n\n${image("b2")} tall`, "a1")).toBe(`## Look\n\n\n\n${image("b2")} tall`);
    expect(withoutImage(image("a1") + " tall", null)).toBe(image("a1") + " tall");
  });
});

describe("mention autocomplete", () => {
  it("replaces only the active query and restores the caret", () => {
    const body = "Explore @Silver Co. Bring a map.";
    const range = mentionQuery(body, body.indexOf("."));
    expect(range?.query).toBe("Silver Co");
    const result = insertMention(body, range!, entity);
    expect(result.body).toBe(`Explore @[Silver Coast](entity:${entity.id}). Bring a map.`);
    expect(result.body[result.caret]).toBe(".");
  });

  it("inserts a book mention for a book search result", () => {
    const body = "Cast @fire now";
    const range = mentionQuery(body, "Cast @fire".length);
    expect(range?.query).toBe("fire");
    const result = insertBookMention(body, range!, { ref: "spell/fire-bolt|phb", name: "Fire Bolt" });
    expect(result.body).toBe("Cast @[Fire Bolt](5e:spell/fire-bolt|phb) now");
    expect(result.body.slice(result.caret)).toBe(" now");
  });

  it("ignores email addresses, completed mentions, and selections", () => {
    expect(mentionQuery("name@example", 12)).toBeNull();
    const completed = `@[Silver Coast](entity:${entity.id})`;
    expect(mentionQuery(completed, completed.length)).toBeNull();
    expect(mentionQuery("@Sil", 1, 4)).toBeNull();
  });
});

describe("Markdown mentions", () => {
  it("keeps world and book mentions inside Table mode", () => {
    const body = `@[Shop](entity:${entity.id}) and @[Dagger](5e:item/dagger|phb).`;
    const html = renderToStaticMarkup(<Markdown remarkPlugins={[[remarkMentions, "campaign", true]]}>{body}</Markdown>);
    expect(html).toContain(`href="/table/world/${entity.id}?campaign=campaign"`);
    expect(html).toContain('href="/table/reference?ref=item%2Fdagger%7Cphb"');
  });

  it("renders entity and book chips while preserving Markdown and code", () => {
    const body = "## Places\n\n**@[" + entity.name + "](entity:" + entity.id + ")** and @[Dagger](5e:item/dagger|phb)."
      + "\n\n`@[Dagger](5e:item/dagger|phb)` and [regular link](https://example.com).";
    const html = renderToStaticMarkup(<Markdown skipHtml remarkPlugins={[[remarkMentions, "campaign"]]}>{body}</Markdown>);
    expect(html).toContain("<h2>Places</h2>");
    expect(html).toContain(`<strong><a href="/manage/world/${entity.id}?campaign=campaign" class="world-chip">Silver Coast</a></strong>`);
    expect(html).toContain('<a href="/manage/reference?ref=item%2Fdagger%7Cphb" class="world-chip">Dagger</a>');
    expect(html).toContain("<code>@[Dagger](5e:item/dagger|phb)</code>");
    expect(html).toContain('<a href="https://example.com">regular link</a>');
  });
});

it("links 5e reference tags without interpreting tags inside code", () => {
  const notes = "Meet a {@creature goblin|MM|lookout}. Keep `{@creature goblin}` verbatim.";
  const html = renderToStaticMarkup(<Markdown remarkPlugins={[[remarkMentions, "campaign", true]]}>{notes}</Markdown>);
  expect(html).toContain('<a href="/table/reference?ref=creature%2Fgoblin%7Cmm" class="world-chip">lookout</a>');
  expect(html).toContain("<code>{@creature goblin}</code>");
});

it("shows the readable text of 5e tags that have no book record", () => {
  const notes = "Roll {@dice 2d6} vs {@dc 13}; it is {@b very} {@damage 1d8|one d8} hot.";
  const html = renderToStaticMarkup(<Markdown remarkPlugins={[[remarkMentions, "campaign"]]}>{notes}</Markdown>);
  expect(html).toContain("Roll 2d6 vs DC 13; it is very one d8 hot.");
});

describe("roll-table embeds", () => {
  it("turns table embeds into roll links without touching mentions", () => {
    const tableId = "0b7cfe0e-7d3c-4c39-9e9f-2b1f3c1d2e4f";
    const body = `Weather today: @[Sky](table:${tableId}). See @[Shop](entity:${entity.id}) or [table](table:${tableId}).`;
    const html = renderToStaticMarkup(<Markdown remarkPlugins={[[remarkMentions, "campaign"]]}>{body}</Markdown>);
    expect(html).toContain(`<a href="#roll-table-${tableId}" class="world-roll">Sky</a>`);
    expect(html).not.toContain("@<a");
    expect(html).toContain(`href="/manage/world/${entity.id}?campaign=campaign" class="world-chip"`);
    expect(html.match(/world-roll/g)).toHaveLength(1);
  });
});

describe("combat links", () => {
  it("turns prepared combat links into links to the tracker", () => {
    const combatId = "0b7cfe0e-7d3c-4c39-9e9f-2b1f3c1d2e4f";
    const body = `Then @[Ambush at the ford](combat:${combatId}) and @[Shop](entity:${entity.id}).`;
    const html = renderToStaticMarkup(<Markdown remarkPlugins={[[remarkMentions, "campaign", true]]}>{body}</Markdown>);
    expect(html).toContain(`<a href="/table/combat?campaign=campaign&amp;encounter=${combatId}" class="world-chip world-combat">Ambush at the ford</a>`);
    expect(html).not.toContain("@<a");
    expect(html).toContain(`href="/table/world/${entity.id}?campaign=campaign" class="world-chip"`);
  });
});
