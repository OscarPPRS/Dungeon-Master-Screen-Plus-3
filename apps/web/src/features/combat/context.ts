import type { Encounter } from "./model.js";

/**
 * What the DM had on screen in an encounter (selection, targets, scroll and undo history), kept in sessionStorage
 * so it survives a visit to another page or a reload of this browser tab and never reaches another one.
 */
type Snapshot = Omit<Encounter, "log">;
/** `after` is the fingerprint of the state the change produced; undo only applies while it still matches. */
export interface UndoStep { before: Snapshot; after: string }
interface CombatContext {
  selection?: string;
  targets: string[];
  scroll?: number;
  /** Selection, targets and scroll are only restored on the turn they were saved in. */
  turn: string;
  undo: UndoStep[];
}

export const undoLimit = 10;

const contextKey = (campaignId: string, encounterId: string) => "dmsp.combat.context:" + campaignId + ":" + encounterId;
const lastKey = (campaignId: string) => "dmsp.combat.last:" + campaignId;

function read(key: string) {
  try { return window.sessionStorage.getItem(key) ?? undefined; } catch { return undefined; }
}

function write(key: string, value: string) {
  try {
    window.sessionStorage.setItem(key, value);
    return true;
  } catch { return false; }
}

export const turnKey = ({ round, activeId }: Pick<Encounter, "round" | "activeId">) => round + ":" + (activeId ?? "");

export function readContext(encounter: Pick<Encounter, "id" | "campaignId" | "round" | "activeId">): Omit<CombatContext, "turn"> {
  try {
    const value = JSON.parse(read(contextKey(encounter.campaignId, encounter.id)) ?? "{}") as Partial<CombatContext>;
    const undo = value.undo ?? [];
    return value.turn === turnKey(encounter)
      ? { selection: value.selection, targets: value.targets ?? [], scroll: value.scroll, undo } : { targets: [], undo };
  } catch {
    return { targets: [], undo: [] };
  }
}

/** Drops the oldest undo steps when the storage quota is reached. */
export function writeContext(campaignId: string, encounterId: string, context: CombatContext) {
  for (let skip = 0; skip <= context.undo.length; skip++) {
    if (write(contextKey(campaignId, encounterId), JSON.stringify({ ...context, undo: context.undo.slice(skip) }))) return;
  }
}

/** The encounter the Combat tab reopens; an empty id forgets it. */
export function rememberEncounter(campaignId: string, encounterId: string) {
  write(lastKey(campaignId), encounterId);
}

export function lastEncounter(campaignId: string) {
  return read(lastKey(campaignId)) || undefined;
}

/** The game state as text, without sync fields or the log, whatever the key order. */
export function fingerprint({ name, combatants, round, activeId, acted, finished }: Snapshot) {
  const text = canonical({ name, combatants, round, activeId, acted, finished });
  // Two 32-bit FNV-style hashes: cheap on the tablet and enough to tell two states of one encounter apart.
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < text.length; index++) {
    first = Math.imul(first ^ text.charCodeAt(index), 0x01000193);
    second = Math.imul(second ^ text.charCodeAt(index), 0x85ebca6b);
  }
  return [first >>> 0, second >>> 0, text.length].map(part => part.toString(36)).join("-");
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_, item: unknown) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))) : item);
}
