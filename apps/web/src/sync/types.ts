import type { SyncFields } from "@dmsp/shared";

export type SyncTable =
  | "campaigns" | "entities" | "name_cultures" | "assets" | "maps"
  | "map_versions" | "map_markers" | "random_tables" | "combats" | "sessions"
  | "world_calendars" | "world_clocks" | "world_events";

export interface SyncItem {
  table: SyncTable;
  record: SyncFields & { campaignId?: string } & Record<string, unknown>;
}

export interface SyncPage {
  cursor: string | null;
  hasMore: boolean;
  items: SyncItem[];
}

export type SessionPrep = Record<
  "characters" | "opening" | "scenes" | "discoveries" | "locations" | "npcs" | "opposition" | "rewards",
  string
>;

export interface SessionData {
  name: string;
  status: "draft" | "ready";
  prep: SessionPrep;
  revealed?: { id: string; at: string }[];
  log?: { id: string; at: string; text: string }[];
  loot?: LootEntry[];
  improvised?: ImprovisedNpc[];
  /** Campaign entity ids likely to appear this session, in the DM's order. */
  cast?: string[];
  /** Prepared combat ids linked to this session, in the DM's order. */
  combats?: string[];
}

/** Treasure the DM hands out, with where it came from and who took it (DM territory, never a PC inventory). */
export interface LootEntry {
  id: string;
  at: string;
  item: string;
  quantity: number;
  valueCp: number | null;
  source: "encounter" | "location" | "shop" | "other";
  sourceId: string | null;
  sourceLabel: string;
  /** Free text or a PC mention `@[Name](entity:<uuid>)`. */
  recipient: string;
}

/** An NPC made up at the table; the server creates the `npc` entry with this id when the session is saved. */
export interface ImprovisedNpc {
  id: string;
  at: string;
  name: string;
  line: string;
  locationId: string | null;
}

export type SessionMutation = { id: string } & (
  | { kind: "create"; data: Pick<SessionData, "name"> & Partial<SessionData> }
  | { kind: "update"; version: number; data: SessionData }
  | { kind: "delete"; version: number }
);

export interface PendingSession {
  operationId: number;
  mutation: SessionMutation;
  issue?: { kind: "conflict" | "rejected" | "unconfirmed" | "checkpoint"; message: string };
}

export interface CampaignSyncState {
  cursor?: string | null;
  records: Record<string, SyncItem>;
  pending: PendingSession[];
}

export type LiveTable = "combats" | "sessions";
export type LiveRecord = SyncFields & { campaignId: string };
export interface LiveDraft {
  table: LiveTable;
  record: LiveRecord;
  create: boolean;
  revision: number;
}

export interface StoredCampaign extends CampaignSyncState {
  generation: number;
  nextOperation: number;
  live?: Record<string, LiveDraft>;
  liveAcknowledged?: Record<string, number>;
}
