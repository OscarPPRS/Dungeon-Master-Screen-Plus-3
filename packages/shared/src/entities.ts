import { z } from "zod";
import { SyncFields } from "./sync.js";
import { PartialZoneProfile, Wealth } from "./zones.js";
import { DatedEvent } from "./calendar.js";

/** Dated events on the campaign calendar (see `calendar.ts`); NPCs, factions, locations and threats. */
const Dates = z.array(DatedEvent).max(50).default([]);

const Id = z.string().uuid();
/** Reference to book content, see `data5e.ts` (`creature/goblin|mm`). */
const BookRef = z.string();
/** Book spells an NPC or campaign monster casts (`spell/fireball|phb`), shown as links on its sheet. */
const Spells = z.array(BookRef.max(512)).max(100).default([]);

export const Campaign = SyncFields.extend({
  name: z.string().min(1),
  description: z.string().default(""),
  /** In-world current date, free-form until V1 (Living world) defines calendars. */
  currentDate: z.string().nullable().default(null),
});
export type Campaign = z.infer<typeof Campaign>;

export const ENTITY_TYPES = [
  "location", "shop", "npc", "faction", "item", "monster", "threat", "pc", "document",
] as const;
export const EntityType = z.enum(ENTITY_TYPES);
export type EntityType = z.infer<typeof EntityType>;

// ---- Type-specific data -------------------------------------------------------------

export const LocationKind = z.enum([
  "region", "settlement", "building", "district", "dungeon", "room", "landmark", "camp", "other",
]);
export const LocationData = z.object({
  kind: LocationKind,
  zone: PartialZoneProfile.default({}),
  status: z.string().default(""), // "intact", "ruined", "taken by …"
  discovered: z.boolean().default(false),
  dates: Dates,
});

export const InventoryLine = z.object({
  ref: BookRef.nullable(), // null = custom line
  name: z.string(),
  priceCp: z.number().int().nonnegative().nullable(),
  quantity: z.number().int().nonnegative().nullable(), // null = unlimited
  notes: z.string().default(""),
  hiddenDc: z.number().int().nullable().default(null), // e.g. the +1 dagger behind DC 20 Investigation
});
export const ShopData = z.object({
  businessType: z.string(), // "armory", "tavern", "alchemist", …
  ownerId: Id.nullable().default(null),
  wealth: Wealth.nullable().default(null),
  inventory: z.array(InventoryLine).default([]),
  menu: z.array(InventoryLine).default([]),
  lastSale: z.object({
    version: SyncFields.shape.version,
    index: z.number().int().nonnegative(),
    quantity: z.number().int().positive(),
    unitPriceCp: z.number().int().nonnegative(),
    buyer: z.string().optional(),
    journal: z.object({ sessionId: Id, entryId: Id }).optional(),
  }).optional(),
});

export const NpcData = z.object({
  race: z.string().default(""),
  profession: z.string().default(""),
  factionId: Id.nullable().default(null),
  homeLocationId: Id.nullable().default(null),
  motivation: z.string().default(""),
  quirk: z.string().default(""),
  voice: z.string().default(""),
  statsRef: BookRef.nullable().default(null), // book creature or `entity:<monster id>`
  spells: Spells,
  alive: z.boolean().default(true),
  dates: Dates,
});

export const FactionData = z.object({
  motivation: z.string().default(""),
  structure: z.array(z.object({ rank: z.string(), description: z.string() })).default([]),
  nameCultureId: Id.nullable().default(null),
  relations: z.array(z.object({ factionId: Id, stance: z.enum(["ally", "neutral", "rival", "enemy"]) })).default([]),
  attitudeToParty: z.enum(["friendly", "neutral", "hostile", "unknown"]).default("unknown"),
  dates: Dates,
});

export const ItemData = z.object({
  ref: BookRef.nullable().default(null), // null = homebrew
  holderId: Id.nullable().default(null), // NPC, PC or location
});

export const MonsterData = z.object({
  baseRef: BookRef.nullable().default(null), // copied-and-modified book creature
  /** Stat block in 5e.tools monster JSON shape so the renderer (D2) can draw it. */
  statblock: z.record(z.string(), z.unknown()).default({}),
  spells: Spells,
});

export const ThreatData = z.object({
  goal: z.string().default(""),
  steps: z.array(z.object({ text: z.string(), done: z.boolean() })).default([]),
  ifUnchecked: z.string().default(""),
  dates: Dates,
});

export const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"] as const;
export type Ability = typeof ABILITIES[number];
const Save = z.number().int().min(-20).max(30);

export const PcData = z.object({
  maxHp: z.number().int().min(0).max(999999).optional(),
  ac: z.number().int().min(0).max(999999).optional(),
  // Combat reference the DM types once (DM territory): never tracked resources, slots or money.
  initiativeBonus: z.number().int().min(-20).max(30).optional(),
  speed: z.string().max(120).optional(),
  spellSaveDc: z.number().int().min(0).max(99).optional(),
  saves: z.object({ str: Save, dex: Save, con: Save, int: Save, wis: Save, cha: Save }).partial().default({}),
  combatNotes: z.string().max(500).optional(),
  player: z.string().default(""),
  race: z.string().default(""),
  className: z.string().default(""),
  level: z.number().int().min(1).max(20).default(1),
  background: z.string().default(""),
  passives: z.object({ perception: z.number().int(), investigation: z.number().int(), insight: z.number().int() }).partial().default({}),
  skills: z.array(z.string()).default([]),
  languages: z.array(z.string()).default([]),
  goals: z.string().default(""),
  active: z.boolean().default(true),
});

export const DocumentData = z.object({ handout: z.boolean().default(false) });

export const ENTITY_DATA = {
  location: LocationData, shop: ShopData, npc: NpcData, faction: FactionData, item: ItemData,
  monster: MonsterData, threat: ThreatData, pc: PcData, document: DocumentData,
} as const satisfies Record<EntityType, z.ZodTypeAny>;

// ---- Entity -------------------------------------------------------------------------

/**
 * Every world object is an Entity. `body` is Markdown in which mentions are written as
 * `@[Label](entity:<uuid>)` or `@[Label](5e:<book ref>)` — see `mentions.ts`.
 * `parentId` builds the place hierarchy (island > village > building > room) and also
 * lets shops live inside a location.
 */
const EntityBase = SyncFields.extend({
  campaignId: Id,
  name: z.string().min(1),
  summary: z.string().default(""),
  body: z.string().default(""),
  imageAssetId: Id.nullable().default(null),
  tags: z.array(z.string()).default([]),
  parentId: Id.nullable().default(null),
});

export const Entity = z.discriminatedUnion("type", [
  EntityBase.extend({ type: z.literal("location"), data: LocationData }),
  EntityBase.extend({ type: z.literal("shop"), data: ShopData }),
  EntityBase.extend({ type: z.literal("npc"), data: NpcData }),
  EntityBase.extend({ type: z.literal("faction"), data: FactionData }),
  EntityBase.extend({ type: z.literal("item"), data: ItemData }),
  EntityBase.extend({ type: z.literal("monster"), data: MonsterData }),
  EntityBase.extend({ type: z.literal("threat"), data: ThreatData }),
  EntityBase.extend({ type: z.literal("pc"), data: PcData }),
  EntityBase.extend({ type: z.literal("document"), data: DocumentData }),
]);
export type Entity = z.infer<typeof Entity>;
export type EntityOf<T extends EntityType> = Extract<Entity, { type: T }>;

/** Light row from `GET entities?view=index`, for lists and pickers: no notes, summary, tags or type data. */
export type EntityIndexEntry = Pick<Entity, "id" | "campaignId" | "type" | "name" | "parentId" | "imageAssetId"> & {
  parentName: string | null;
};

/** Name lists per culture (faction or region). Used names are marked, never deleted. */
export const NameCulture = SyncFields.extend({
  campaignId: Id,
  name: z.string(),
  lists: z.record(z.string(), z.array(z.string())), // { male: [...], female: [...], family: [...] }
  used: z.array(z.string()).default([]),
});
export type NameCulture = z.infer<typeof NameCulture>;
