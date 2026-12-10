import { describe, expect, it } from "vitest";
import { climateOf, rollWatches, rollWeather, seasonOf, travelDays, watchName, weatherText } from "./travel.js";

describe("travel weather", () => {
  it("is deterministic for the same seed and varies across days", () => {
    const first = rollWeather({ biome: "forest", season: "autumn", seed: "campaign|7/1/2" });
    expect(rollWeather({ biome: "forest", season: "autumn", seed: "campaign|7/1/2" })).toEqual(first);
    const days = Array.from({ length: 30 }, (_, day) =>
      rollWeather({ biome: "forest", season: "autumn", seed: "campaign|7/1/" + day }).condition);
    expect(new Set(days).size).toBeGreaterThan(2);
  });

  it("reads the climate from the biome and the season from the calendar", () => {
    expect(climateOf("arctic")).toBe("polar");
    expect(climateOf("My haunted moor")).toBe("temperate");
    expect([1, 2, 3, 6, 9, 12].map(month => seasonOf(month, 12)))
      .toEqual(["winter", "winter", "spring", "summer", "autumn", "winter"]);
    expect([1, 2, 3, 4].map(month => seasonOf(month, 4))).toEqual(["winter", "spring", "summer", "autumn"]);
    const underground = rollWeather({ biome: "underdark", season: "summer", seed: "x" });
    expect(underground).toMatchObject({ condition: "still", temperature: "mild" });
    const desert = Array.from({ length: 40 }, (_, day) => rollWeather({ biome: "desert", season: "summer", seed: "d" + day }));
    expect(desert.every(day => ["clear", "heatwave", "windy", "sandstorm"].includes(day.condition))).toBe(true);
    expect(desert.some(day => day.temperature === "hot")).toBe(true);
    expect(weatherText({ condition: "rain", temperature: "cold" }, "es")).toBe("lluvia, frío");
  });
});

describe("watch checks", () => {
  it("rolls one check per watch per day and flags encounters at or below the chance", () => {
    const rolls = [1, 6, 3, 2, 5, 1, 4, 6];
    const checks = rollWatches({ days: 2, watches: 4, chance: 2, die: 6 }, max => {
      expect(max).toBe(6);
      return rolls.shift()!;
    });
    expect(checks).toHaveLength(8);
    expect(checks.filter(check => check.encounter).map(({ day, watch }) => [day, watch]))
      .toEqual([[1, 1], [1, 4], [2, 2]]);
    expect(watchName(3, 4, "en")).toBe("first night watch");
    expect(watchName(3, 5, "es")).toBe("guardia 3");
  });

  it("counts every started travel day, capped", () => {
    expect(travelDays(60)).toBe(1);
    expect(travelDays(1440)).toBe(1);
    expect(travelDays(1441)).toBe(2);
    expect(travelDays(1440 * 500)).toBe(60);
  });
});
