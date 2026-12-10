// Pure helpers for the campaign journal: text search across sessions and the loot ledger.
import type { LootEntry } from "../../sync/index.js";
import type { Session } from "./SessionsPage.js";
import { steps, type Step } from "./steps.js";

const MENTION = /@\[([^\]]+)\]\((?:entity|5e):[^)\s]+\)/g;

/** Mentions read as their label; whitespace collapses so snippets stay on one line. */
export function plainText(text: string) {
  return text.replace(MENTION, "$1").replace(/\s+/g, " ").trim();
}

/** Lower-case without accents, keeping a map from each folded character to its index in `text`. */
export function fold(text: string) {
  let folded = "";
  const index: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const part = text[i]!.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    for (const char of part) {
      folded += char;
      index.push(i);
    }
  }
  return { folded, index };
}

export type JournalField = "name" | Step | "log" | "outcome" | "treasure" | "consequences" | "loot" | "improvised";
export interface JournalHit {
  field: JournalField;
  /** Journal entry time, for log lines, loot and improvised NPCs. */
  at?: string;
  text: string;
  /** [start, end) ranges inside `text` to highlight. */
  ranges: [number, number][];
}
export interface JournalResult { session: Session; hits: JournalHit[] }

/** Every term (accent- and case-insensitive) must appear in the same field; returns a snippet around the first match. */
export function matchText(raw: string, terms: string[], radius = 70): Omit<JournalHit, "field"> | undefined {
  const text = plainText(raw);
  if (!text || !terms.length) return;
  const { folded, index } = fold(text);
  const ranges: [number, number][] = [];
  for (const term of terms) {
    let from = folded.indexOf(term);
    if (from < 0) return;
    while (from >= 0) {
      ranges.push([index[from]!, index[from + term.length - 1]! + 1]);
      from = folded.indexOf(term, from + term.length);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  const start = Math.max(0, merged[0]![0] - radius);
  const end = Math.min(text.length, Math.max(merged[0]![1] + radius, start + radius * 2));
  const prefix = start > 0 ? "…" : "";
  const shift = prefix.length - start;
  return {
    text: prefix + text.slice(start, end) + (end < text.length ? "…" : ""),
    ranges: merged.filter(([from, to]) => from >= start && to <= end).map(([from, to]) => [from + shift, to + shift]),
  };
}

export function searchTerms(query: string) {
  return fold(query).folded.split(/\s+/).filter(Boolean);
}

/** Searches titles, the eight prep notes, journal lines, the outcome, loot and improvised NPCs. Newest sessions first. */
export function searchJournal(sessions: readonly Session[], query: string): JournalResult[] {
  const terms = searchTerms(query);
  if (!terms.length) return [];
  const results: JournalResult[] = [];
  for (const session of sessions) {
    const hits: JournalHit[] = [];
    const add = (field: JournalField, text: string | undefined, at?: string) => {
      const hit = text ? matchText(text, terms) : undefined;
      if (hit) hits.push({ field, ...hit, ...(at && { at }) });
    };
    add("name", session.name);
    for (const step of steps) add(step, session.prep[step]);
    for (const entry of session.log ?? []) add("log", entry.text, entry.at);
    add("outcome", session.outcome?.summary);
    add("treasure", session.outcome?.treasure);
    add("consequences", session.outcome?.consequences);
    for (const entry of session.loot ?? []) {
      add("loot", [entry.item, entry.sourceLabel, entry.recipient].filter(Boolean).join(" · "), entry.at);
    }
    for (const npc of session.improvised ?? []) add("improvised", [npc.name, npc.line].filter(Boolean).join(" · "), npc.at);
    if (hits.length) results.push({ session, hits });
  }
  return results.sort((a, b) => b.session.createdAt.localeCompare(a.session.createdAt) || a.session.id.localeCompare(b.session.id));
}

export interface LootRow { entry: LootEntry; session: Pick<Session, "id" | "name" | "status" | "createdAt"> }
export interface LootFilter { query?: string; source?: LootEntry["source"] | ""; sessionId?: string; recipient?: string }

/** Every awarded item across the campaign, newest first. */
export function lootLedger(sessions: readonly Session[]): LootRow[] {
  return sessions.flatMap(session => (session.loot ?? []).map(entry => ({
    entry, session: { id: session.id, name: session.name, status: session.status, createdAt: session.createdAt },
  }))).sort((a, b) => b.entry.at.localeCompare(a.entry.at) || a.entry.id.localeCompare(b.entry.id));
}

export function filterLoot(rows: readonly LootRow[], filter: LootFilter) {
  const terms = searchTerms(filter.query ?? "");
  const recipient = searchTerms(filter.recipient ?? "");
  const has = (text: string, wanted: string[]) => {
    const folded = fold(plainText(text)).folded;
    return wanted.every(term => folded.includes(term));
  };
  return rows.filter(({ entry, session }) => (!filter.source || entry.source === filter.source) &&
    (!filter.sessionId || session.id === filter.sessionId) &&
    has(entry.recipient, recipient) &&
    has([entry.item, entry.sourceLabel, entry.recipient, session.name].join(" "), terms));
}

/** Distinct recipients as typed (mentions keep their label), for the filter list. */
export function recipients(rows: readonly LootRow[]) {
  return [...new Set(rows.map(row => plainText(row.entry.recipient)).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

export function totalCp(rows: readonly LootRow[]) {
  return rows.reduce((sum, row) => sum + (row.entry.valueCp ?? 0), 0);
}

/** 1234 cp → "12 gp 3 sp 4 cp" (po/pp/pc in Castellano). */
export function formatCp(copper: number, language: "en" | "es" = "en") {
  const names = language === "es" ? ["po", "pp", "pc"] : ["gp", "sp", "cp"];
  const parts = [Math.floor(copper / 100), Math.floor(copper / 10) % 10, copper % 10];
  return parts.map((amount, index) => amount ? `${amount.toLocaleString(language)} ${names[index]}` : "").filter(Boolean).join(" ")
    || "0 " + names[2];
}
