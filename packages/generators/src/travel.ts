/**
 * Travel helpers: simple daily weather from the zone biome and the calendar season, and per-watch
 * random encounter checks. Weather is deterministic for a seed (campaign + day + climate), so the
 * same day in the same climate always has the same weather.
 */

export const SEASONS = ["winter", "spring", "summer", "autumn"] as const;
export type Season = typeof SEASONS[number];

/**
 * Season of a month assuming the year starts in midwinter (northern-hemisphere style, as most fantasy
 * calendars do): with 12 months, months 12, 1 and 2 are winter, 3–5 spring, 6–8 summer and 9–11 autumn.
 */
export function seasonOf(month: number, monthCount: number): Season {
  const count = Math.max(1, monthCount);
  const position = ((month - 0.5) / count + 1 / 12) % 1;
  return SEASONS[Math.min(3, Math.floor(position * 4))]!;
}

export const CLIMATES = ["polar", "arid", "tropical", "temperate", "wet", "alpine", "underground", "underwater"] as const;
export type Climate = typeof CLIMATES[number];

const biomeClimate: Record<string, Climate> = {
  arctic: "polar", desert: "arid", wasteland: "arid", savanna: "tropical",
  coastal: "wet", swamp: "wet", mountain: "alpine", hill: "temperate",
  forest: "temperate", grassland: "temperate", urban: "temperate",
  underdark: "underground", underwater: "underwater",
};

/** Built-in biomes map to a climate; custom biomes are treated as temperate. */
export function climateOf(biome: string): Climate {
  return biomeClimate[biome.trim().toLowerCase()] ?? "temperate";
}

export const WEATHER_CONDITIONS = [
  "clear", "cloudy", "windy", "fog", "rain", "storm", "snow", "blizzard", "heatwave", "sandstorm", "still", "currents",
] as const;
export type WeatherCondition = typeof WEATHER_CONDITIONS[number];
export const TEMPERATURES = ["freezing", "cold", "mild", "warm", "hot"] as const;
export type Temperature = typeof TEMPERATURES[number];

type Row = [WeatherCondition, number];
/** Weighted conditions per climate; the season shifts weights and temperature. */
const conditions: Record<Climate, Record<Season, Row[]>> = {
  polar: {
    winter: [["clear", 3], ["cloudy", 3], ["windy", 3], ["snow", 5], ["blizzard", 4]],
    spring: [["clear", 4], ["cloudy", 4], ["windy", 3], ["snow", 4], ["blizzard", 1]],
    summer: [["clear", 6], ["cloudy", 4], ["fog", 3], ["windy", 2], ["snow", 1]],
    autumn: [["clear", 3], ["cloudy", 4], ["windy", 3], ["snow", 4], ["blizzard", 2]],
  },
  arid: {
    winter: [["clear", 10], ["cloudy", 3], ["windy", 3], ["sandstorm", 1], ["rain", 1]],
    spring: [["clear", 10], ["windy", 4], ["sandstorm", 2], ["cloudy", 2]],
    summer: [["clear", 8], ["heatwave", 6], ["windy", 2], ["sandstorm", 3]],
    autumn: [["clear", 10], ["windy", 4], ["sandstorm", 2], ["cloudy", 2], ["storm", 1]],
  },
  tropical: {
    winter: [["clear", 8], ["cloudy", 4], ["windy", 2], ["rain", 2]],
    spring: [["clear", 6], ["cloudy", 4], ["rain", 4], ["storm", 2]],
    summer: [["clear", 3], ["cloudy", 4], ["rain", 7], ["storm", 4], ["heatwave", 2]],
    autumn: [["clear", 5], ["cloudy", 4], ["rain", 5], ["storm", 2]],
  },
  temperate: {
    winter: [["clear", 4], ["cloudy", 5], ["windy", 2], ["fog", 2], ["rain", 2], ["snow", 4], ["blizzard", 1]],
    spring: [["clear", 6], ["cloudy", 5], ["windy", 2], ["fog", 2], ["rain", 5], ["storm", 1]],
    summer: [["clear", 10], ["cloudy", 4], ["windy", 1], ["rain", 2], ["storm", 2], ["heatwave", 1]],
    autumn: [["clear", 5], ["cloudy", 6], ["windy", 3], ["fog", 3], ["rain", 5], ["storm", 1]],
  },
  wet: {
    winter: [["cloudy", 6], ["fog", 4], ["windy", 3], ["rain", 6], ["storm", 2], ["snow", 1]],
    spring: [["clear", 4], ["cloudy", 5], ["fog", 4], ["rain", 6], ["storm", 1]],
    summer: [["clear", 6], ["cloudy", 4], ["fog", 2], ["rain", 5], ["storm", 3]],
    autumn: [["clear", 3], ["cloudy", 5], ["fog", 5], ["windy", 3], ["rain", 6], ["storm", 3]],
  },
  alpine: {
    winter: [["clear", 3], ["cloudy", 3], ["windy", 4], ["snow", 6], ["blizzard", 4]],
    spring: [["clear", 5], ["cloudy", 4], ["windy", 4], ["fog", 2], ["snow", 4], ["rain", 2]],
    summer: [["clear", 8], ["cloudy", 4], ["windy", 3], ["fog", 2], ["storm", 3], ["rain", 2]],
    autumn: [["clear", 5], ["cloudy", 4], ["windy", 4], ["fog", 3], ["snow", 4], ["storm", 1]],
  },
  underground: { winter: [["still", 1]], spring: [["still", 1]], summer: [["still", 1]], autumn: [["still", 1]] },
  underwater: {
    winter: [["still", 2], ["currents", 3]], spring: [["still", 3], ["currents", 2]],
    summer: [["still", 3], ["currents", 1]], autumn: [["still", 2], ["currents", 3]],
  },
};

/** Base temperature index (into TEMPERATURES) per climate and season. */
const baseTemperature: Record<Climate, Record<Season, number>> = {
  polar: { winter: 0, spring: 0, summer: 1, autumn: 0 },
  arid: { winter: 2, spring: 3, summer: 4, autumn: 3 },
  tropical: { winter: 3, spring: 3, summer: 4, autumn: 3 },
  temperate: { winter: 1, spring: 2, summer: 3, autumn: 2 },
  wet: { winter: 1, spring: 2, summer: 2, autumn: 2 },
  alpine: { winter: 0, spring: 1, summer: 2, autumn: 1 },
  underground: { winter: 2, spring: 2, summer: 2, autumn: 2 },
  underwater: { winter: 1, spring: 2, summer: 2, autumn: 2 },
};

const conditionShift: Partial<Record<WeatherCondition, number>> = { snow: -1, blizzard: -1, heatwave: 1, storm: -1 };

/** Small deterministic PRNG (FNV-1a hash of the seed, then mulberry32); returns floats in [0, 1). */
export function seededRandom(seed: string): () => number {
  let state = 2166136261;
  for (let index = 0; index < seed.length; index++) state = Math.imul(state ^ seed.charCodeAt(index), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export type Weather = { climate: Climate; season: Season; condition: WeatherCondition; temperature: Temperature };

export function rollWeather({ biome, season, seed }: { biome: string; season: Season; seed: string }): Weather {
  const climate = climateOf(biome);
  const random = seededRandom(seed + "|" + climate);
  const rows = conditions[climate][season];
  const total = rows.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = random() * total;
  const condition = rows.find(([, weight]) => (roll -= weight) < 0)?.[0] ?? rows[0]![0];
  const swing = climate === "underground" ? 0 : Math.floor(random() * 3) - 1;
  const index = Math.max(0, Math.min(4, baseTemperature[climate][season] + swing + (conditionShift[condition] ?? 0)));
  return { climate, season, condition, temperature: TEMPERATURES[index]! };
}

/** Allowed dice for watch checks ("1 on d6" and friends). */
export const CHECK_DICE = [4, 6, 8, 10, 12, 20] as const;
export type WatchCheckOptions = { days: number; watches: number; chance: number; die: number };
export type WatchCheck = { day: number; watch: number; roll: number; encounter: boolean };

/**
 * One check per watch per day: roll the die, an encounter happens on `chance` or less
 * (chance 1 on a d6 = 1 in 6). `draw(max)` returns an integer in 1..max.
 */
export function rollWatches({ days, watches, chance, die }: WatchCheckOptions, draw: (max: number) => number): WatchCheck[] {
  const checks: WatchCheck[] = [];
  for (let day = 1; day <= days; day++) {
    for (let watch = 1; watch <= watches; watch++) {
      const roll = draw(die);
      checks.push({ day, watch, roll, encounter: roll <= chance });
    }
  }
  return checks;
}

/** Number of travel days that get weather and watch checks: every started day, at least one. */
export const travelDays = (minutes: number, limit = 60) => Math.min(limit, Math.max(1, Math.ceil(minutes / 1440)));

type Language = "en" | "es";
const labels: Record<Language, Record<WeatherCondition | Temperature | "watch" | "morning" | "afternoon" | "night1" | "night2", string>> = {
  en: {
    clear: "clear skies", cloudy: "overcast", windy: "strong wind", fog: "fog", rain: "rain", storm: "thunderstorm",
    snow: "snow", blizzard: "blizzard", heatwave: "scorching heat", sandstorm: "sandstorm", still: "still air",
    currents: "strong currents", freezing: "freezing", cold: "cold", mild: "mild", warm: "warm", hot: "hot",
    watch: "watch {n}", morning: "morning", afternoon: "afternoon", night1: "first night watch", night2: "second night watch",
  },
  es: {
    clear: "despejado", cloudy: "nublado", windy: "viento fuerte", fog: "niebla", rain: "lluvia", storm: "tormenta",
    snow: "nieve", blizzard: "ventisca", heatwave: "calor abrasador", sandstorm: "tormenta de arena", still: "aire quieto",
    currents: "corrientes fuertes", freezing: "gélido", cold: "frío", mild: "templado", warm: "cálido", hot: "caluroso",
    watch: "guardia {n}", morning: "mañana", afternoon: "tarde", night1: "primera guardia nocturna", night2: "segunda guardia nocturna",
  },
};

export function weatherText(weather: Pick<Weather, "condition" | "temperature">, language: Language = "en") {
  return labels[language][weather.condition] + ", " + labels[language][weather.temperature];
}

/** With the default four watches: morning, afternoon and two night watches; otherwise numbered. */
export function watchName(watch: number, watches: number, language: Language = "en") {
  const named = (["morning", "afternoon", "night1", "night2"] as const)[watch - 1];
  return watches === 4 && named ? labels[language][named] : labels[language].watch.replace("{n}", String(watch));
}
