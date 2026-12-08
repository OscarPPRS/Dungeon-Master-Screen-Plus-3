import type { BookKind, BookRecord } from "@dmsp/shared";
import { array, object, strings } from "./json.js";
import type { JsonObject } from "./json.js";

function challengeRating(value: unknown): number | undefined {
  const cr = object(value)?.cr ?? value;
  if (typeof cr === "number") return Number.isFinite(cr) ? cr : undefined;
  if (typeof cr !== "string" || !/^\d+(?:\/\d+)?$/.test(cr)) return undefined;
  const [numerator, denominator = "1"] = cr.split("/");
  return Number(denominator) ? Number(numerator) / Number(denominator) : undefined;
}

export function facetsFor(kind: BookKind, data: JsonObject): BookRecord["facets"] {
  switch (kind) {
    case "creature": return {
      cr: challengeRating(data.cr),
      type: object(data.type)?.type ?? data.type,
      size: typeof data.size === "string" ? [data.size] : strings(data.size),
      environment: strings(data.environment),
      alignment: array(data.alignment),
    };
    case "item": return {
      rarity: data.rarity, valueCp: data.value, weightLb: data.weight,
      itemType: data.type, reqAttune: data.reqAttune ?? false,
    };
    case "spell": return { level: data.level, school: data.school, classes: data.classes };
    case "subclass": return { className: data.className, classSource: data.classSource };
    case "loot": return { crMin: data.crMin, crMax: data.crMax };
    default: return {};
  }
}
