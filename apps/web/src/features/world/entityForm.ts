import {
  ABILITIES, Civilization, Danger, ENTITY_DATA, Entity, LocationKind, Wealth, newSyncFields, type EntityType,
} from "@dmsp/shared";

type FieldSpec =
  | { kind: "text" | "nullable" | "number" | "optionalNumber" | "nullableNumber" | "boolean" | "lines" | "json" | "culture" | "dates" }
  | { kind: "enum" | "nullableEnum"; options: readonly string[] }
  | { kind: "entity"; types: readonly EntityType[] }
  | { kind: "bookRefs"; kinds: string }
  | { kind: "group" | "overrides"; fields: Fields }
  | { kind: "rows"; fields: Fields; defaults: Record<string, unknown> };

export type Fields = Record<string, FieldSpec>;
export type FormData = Record<string, unknown>;

const text = { kind: "text" } as const;
const nullable = { kind: "nullable" } as const;
const toggle = { kind: "boolean" } as const;
const lines = { kind: "lines" } as const;
const culture = { kind: "culture" } as const;
const dates = { kind: "dates" } as const;
const spells = { kind: "bookRefs", kinds: "spell" } as const;
const choice = (options: readonly string[]) => ({ kind: "enum", options }) as const;
const entity = (...types: EntityType[]) => ({ kind: "entity", types }) as const;
const rows = (fields: Fields, defaults: FormData) => ({ kind: "rows", fields, defaults }) as const;
const inventory = rows({
  name: text, ref: nullable, priceCp: { kind: "nullableNumber" }, quantity: { kind: "nullableNumber" },
  notes: text, hiddenDc: { kind: "nullableNumber" },
}, { name: "", ref: null, priceCp: null, quantity: null, notes: "", hiddenDc: null });

export const dataFields = {
  location: {
    kind: choice(LocationKind.options), status: text, discovered: toggle,
    zone: {
      kind: "overrides", fields: {
        biome: text, danger: choice(Danger.options), wealth: choice(Wealth.options),
        civilization: choice(Civilization.options), dominantFactionId: entity("faction"), nameCultureId: culture,
        tone: lines, tableIds: lines,
      },
    },
    dates,
  },
  shop: {
    businessType: text, ownerId: entity("npc"), wealth: { kind: "nullableEnum", options: Wealth.options },
    inventory, menu: inventory,
  },
  npc: {
    race: text, profession: text, factionId: entity("faction"), homeLocationId: entity("location"),
    motivation: text, quirk: text, voice: text, statsRef: nullable, spells, alive: toggle, dates,
  },
  faction: {
    motivation: text, structure: rows({ rank: text, description: text }, { rank: "", description: "" }),
    nameCultureId: culture, relations: rows({
      factionId: entity("faction"), stance: choice(["ally", "neutral", "rival", "enemy"]),
    }, { factionId: null, stance: "neutral" }),
    attitudeToParty: choice(["friendly", "neutral", "hostile", "unknown"]),
    dates,
  },
  item: { ref: nullable, holderId: entity("npc", "pc", "location") },
  monster: { baseRef: nullable, statblock: { kind: "json" }, spells },
  threat: {
    goal: text, steps: rows({ text, done: toggle }, { text: "", done: false }), ifUnchecked: text, dates,
  },
  pc: {
    player: text, race: text, className: text, level: { kind: "number" }, background: text,
    maxHp: { kind: "optionalNumber" }, ac: { kind: "optionalNumber" },
    initiativeBonus: { kind: "optionalNumber" }, speed: text, spellSaveDc: { kind: "optionalNumber" },
    saves: { kind: "group", fields: Object.fromEntries(ABILITIES.map(key => [key, { kind: "optionalNumber" } as const])) },
    combatNotes: text,
    passives: { kind: "group", fields: {
      perception: { kind: "optionalNumber" }, investigation: { kind: "optionalNumber" }, insight: { kind: "optionalNumber" },
    } },
    skills: lines, languages: lines, goals: text, active: toggle,
  },
  document: { handout: toggle },
} satisfies { [Type in EntityType]: Record<Exclude<keyof ReturnType<typeof ENTITY_DATA[Type]["parse"]>, "lastSale">, FieldSpec> };

export function defaultData(type: EntityType) {
  const required = type === "location" ? { kind: "other" } : type === "shop" ? { businessType: "" } : {};
  return ENTITY_DATA[type].parse(required);
}

export const splitLines = (value: string) => value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);

export function toForm(fields: Fields, data: FormData): FormData {
  return Object.fromEntries(Object.entries(fields).flatMap(([key, spec]) => {
    const value = data[key];
    if (value === undefined) return [];
    switch (spec.kind) {
      case "lines": return [[key, (value as string[]).join("\n")]];
      case "json": return [[key, JSON.stringify(value, null, 2)]];
      case "group":
      case "overrides": return [[key, toForm(spec.fields, value as FormData)]];
      case "rows": return [[key, (value as FormData[]).map(row => toForm(spec.fields, row))]];
      default: return [[key, value]];
    }
  }));
}

export function fromForm(fields: Fields, form: FormData): FormData {
  return Object.fromEntries(Object.entries(fields).flatMap(([key, spec]) => {
    const value = form[key];
    if (value === undefined) return [];
    switch (spec.kind) {
      case "lines": return [[key, splitLines(String(value))]];
      case "json": return [[key, JSON.parse(String(value))]];
      case "group":
      case "overrides": return [[key, fromForm(spec.fields, value as FormData)]];
      case "rows": return [[key, (value as FormData[]).map(row => fromForm(spec.fields, row))]];
      default: return [[key, value]];
    }
  }));
}

export function newEntity(campaignId: string, type: EntityType): Entity {
  return { ...newSyncFields(), campaignId, type, name: "", body: "", summary: "", tags: [], parentId: null,
    imageAssetId: null, data: defaultData(type) } as Entity;
}

export const coinUnits = { cp: 1, sp: 10, gp: 100 } as const;

export function priceParts(copper: number | null) {
  const unit: keyof typeof coinUnits = copper && copper % coinUnits.gp === 0 ? "gp"
    : copper && copper % coinUnits.sp === 0 ? "sp" : "cp";
  return { unit, amount: copper == null ? null : copper / coinUnits[unit] };
}

export function isDraftDirty(initial: Entity, draft: Entity, type: EntityType, tags: string,
  forms: Partial<Record<EntityType, FormData>>, hasImage: boolean) {
  return hasImage || type !== initial.type || JSON.stringify(draft) !== JSON.stringify(initial)
    || tags !== initial.tags.join("\n") || (Object.keys(forms) as EntityType[]).some(formType => {
      const expected = toForm(dataFields[formType], formType === initial.type ? initial.data : defaultData(formType));
      return JSON.stringify(forms[formType]) !== JSON.stringify(expected);
    });
}

/** Up to `count` unused names from one list, in random order. Nothing is marked used until one is claimed. */
export function nameCandidates(culture: { lists: Record<string, string[]>; used: string[] }, list: string,
  count = 5, random = Math.random) {
  const used = new Set(culture.used);
  const names = [...new Set(culture.lists[list] ?? [])].filter(name => !used.has(name));
  return Array.from({ length: Math.min(count, names.length) }, () =>
    names.splice(Math.floor(random() * names.length), 1)[0]!);
}
