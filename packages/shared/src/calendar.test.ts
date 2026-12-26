import { describe, expect, it } from "vitest";
import { ageOn, crossedDates, dayOrdinal, parseWorldDate } from "./calendar.js";
import { extractTableEmbeds, extractMentions, formatTableEmbed } from "./mentions.js";

const months = [{ name: "Ember", days: 2 }, { name: "Mist", days: 3 }];
const date = (year: number, month: number, day: number) => ({ year, month, day });

describe("calendar dates", () => {
  it("orders dates and rejects ones outside the calendar", () => {
    expect(dayOrdinal(months, date(1, 1, 1))).toBe(0);
    expect(dayOrdinal(months, date(2, 2, 1))).toBe(7);
    expect(dayOrdinal(months, date(1, 1, 3))).toBeNull();
    expect(dayOrdinal(months, date(1, 3, 1))).toBeNull();
    expect(parseWorldDate("7/2/3/480")).toEqual(date(7, 2, 3));
    expect(parseWorldDate("After the frost")).toBeNull();
  });

  it("detects dates reached or passed by an advance exactly once", () => {
    const items = [
      { id: "same-day", date: date(7, 1, 2) },
      { id: "next", date: date(7, 2, 1) },
      { id: "far", date: date(8, 1, 1) },
      { id: "invalid", date: date(7, 2, 9) },
    ];
    const ids = (from: ReturnType<typeof date>, to: ReturnType<typeof date>) =>
      crossedDates(months, from, to, items).map(item => item.id);
    expect(ids(date(7, 1, 2), date(7, 2, 1))).toEqual(["next"]);
    expect(ids(date(7, 1, 1), date(9, 1, 1))).toEqual(["same-day", "next", "far"]);
    expect(ids(date(7, 2, 1), date(7, 2, 1))).toEqual([]);
    expect(ids(date(8, 1, 1), date(7, 1, 1))).toEqual([]);
  });

  it("computes ages from a birth date", () => {
    expect(ageOn(months, date(1, 2, 2), date(31, 2, 1))).toBe(29);
    expect(ageOn(months, date(1, 2, 2), date(31, 2, 2))).toBe(30);
    expect(ageOn(months, date(10, 1, 1), date(9, 1, 1))).toBeNull();
  });
});

describe("table embeds", () => {
  const id = "3f2a7c1e-1111-4222-8333-444455556666";
  it("parses table embeds without treating them as mentions", () => {
    const body = `Weather: ${formatTableEmbed("Sky [today]", id)} and @[Quillwen](entity:${id}) @[Bad](table:nope)`;
    expect(extractTableEmbeds(body)).toEqual([{ label: "Sky today", tableId: id, index: 9 }]);
    expect(extractMentions(body).map(mention => mention.label)).toEqual(["Quillwen"]);
    expect(extractTableEmbeds("@[A](table:" + id.toUpperCase() + ")")[0]?.tableId).toBe(id);
  });
});
