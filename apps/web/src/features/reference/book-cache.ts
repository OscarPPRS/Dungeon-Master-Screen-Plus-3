import { ROUTES, bookRef, type BookKind, type BookRecord } from "@dmsp/shared";
import { normalizeReferenceQuery, referenceAliases } from "@dmsp/data-5e/aliases";
import { ApiRequestError, api } from "../../core/api.js";
import type { CampaignSyncState } from "../../sync/index.js";
import { chapterHeadings } from "./contents.js";

type QuickLink = { ref: string; name: string; heading?: string };
type Quick = { rules: QuickLink[]; conditions: QuickLink[] };
type Summary = Pick<BookRecord, "ref" | "name" | "kind" | "source" | "facets">;
type SearchItem = Summary & { alternatives?: Summary[]; alias?: string; heading?: string };
type Prepared = { records: BookRecord[]; quick: Quick; omitted: number };
const preparedKey = "/offline-book/prepared";
const recentKey = "/offline-book/recent";
const budget = 12 * 1024 * 1024;
const recentBudget = 4 * 1024 * 1024;
const encoder = new TextEncoder();
const cache = () => caches.open("dmsp-book-v1");
const empty: Prepared = { records: [], quick: { rules: [], conditions: [] }, omitted: 0 };
const writes = new Map<string, Promise<void>>();

async function updateCache<T>(key: string, fallback: T, update: (previous: T) => T) {
  async function commit() {
    // Re-read under the lock so writes from another tab are included.
    reads.delete(key);
    const previous = await read(key, fallback);
    await write(key, update(previous));
  }
  const job = (writes.get(key) ?? Promise.resolve()).then(async () => {
    if (navigator.locks) await navigator.locks.request("dmsp-book:" + key, commit);
    else await commit();
  });
  writes.set(key, job.catch(() => {}));
  await job;
}

const reads = new Map<string, Promise<unknown>>();
const channel = typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
  ? new BroadcastChannel("dmsp-book-cache") : undefined;
channel?.addEventListener("message", event => {
  if (event.data !== preparedKey && event.data !== recentKey) return;
  reads.delete(event.data);
  window.dispatchEvent(new Event("dmsp-book-cache"));
});

function read<T>(key: string, fallback: T): Promise<T> {
  const existing = reads.get(key);
  if (existing) return existing as Promise<T>;
  const job = cache().then(storage => storage.match(key)).then(response =>
    response ? response.json() as Promise<T> : fallback);
  reads.set(key, job);
  void job.catch(() => { if (reads.get(key) === job) reads.delete(key); });
  return job;
}

async function write(key: string, value: unknown) {
  await (await cache()).put(key, new Response(JSON.stringify(value), {
    headers: { "Content-Type": "application/json" },
  }));
  reads.set(key, Promise.resolve(value));
  channel?.postMessage(key);
  window.dispatchEvent(new Event("dmsp-book-cache"));
}

export function selectBookRecords(records: BookRecord[], maxBytes: number, maxCount = Infinity) {
  const selected = new Map<string, BookRecord>();
  let remaining = maxBytes - 2;
  for (const record of records) {
    if (selected.size >= maxCount) break;
    if (selected.has(record.ref)) continue;
    const size = encoder.encode(JSON.stringify(record)).length + 1;
    if (size > remaining) continue;
    selected.set(record.ref, record);
    remaining -= size;
  }
  return [...selected.values()];
}

export function creatureReferences(snapshot: CampaignSyncState) {
  const refs = new Set<string>();
  const names = new Set<string>();
  function visit(value: unknown) {
    if (typeof value === "string") {
      for (const match of value.matchAll(/creature\/[a-z0-9-]+\|[a-z0-9-]+/gi)) refs.add(match[0].toLowerCase());
      for (const match of value.matchAll(/\{@creature ([^}|]+)(?:\|([^}|]+))?[^}]*\}/gi)) {
        const name = match[1]!.trim();
        if (match[2]) refs.add(bookRef("creature", name, match[2].trim()));
        else names.add(name);
      }
    } else if (value && typeof value === "object") {
      Object.values(value).forEach(visit);
    }
  }
  for (const { table, record } of Object.values(snapshot.records)) {
    if (record.deletedAt !== null) continue;
    if (table === "combats") visit(record.combatants);
    if (table === "sessions") visit(record.prep);
    if (table === "entities" && record.type === "monster") visit(record.data);
  }
  return { refs, names };
}

/**
 * Book links the DM may tap at the table: `5e:` mentions in session notes and entity bodies, NPC stat blocks
 * and spells, campaign monster spells (any kind, not only creatures).
 */
export function linkedBookReferences(snapshot: CampaignSyncState) {
  const refs = new Set<string>();
  const mentions = (value: unknown) => {
    if (typeof value === "string") for (const match of value.matchAll(/\]\(5e:([a-z-]+\/[^|)\s]+\|[^)\s]+)\)/gi)) refs.add(match[1]!.toLowerCase());
    else if (value && typeof value === "object") Object.values(value).forEach(mentions);
  };
  const add = (value: unknown) => { if (typeof value === "string" && /^[a-z-]+\/[^|]+\|.+$/.test(value)) refs.add(value.toLowerCase()); };
  for (const { table, record } of Object.values(snapshot.records)) {
    if (record.deletedAt !== null) continue;
    if (table === "sessions") { mentions(record.prep); mentions(record.log); }
    if (table !== "entities") continue;
    mentions(record.body);
    const data = record.data as { statsRef?: unknown; spells?: unknown } | undefined;
    add(data?.statsRef);
    if (Array.isArray(data?.spells)) data.spells.forEach(add);
  }
  return refs;
}

async function fetchRecord(ref: string) {
  try {
    return await api<BookRecord>(ROUTES.book + "/record?" + new URLSearchParams({ ref }));
  } catch (error) {
    if (error instanceof ApiRequestError && error.code === "not_found") return undefined;
    throw error;
  }
}

export async function prepareBookCache(snapshot: CampaignSyncState) {
  if (!("caches" in globalThis)) return;
  let quick: Quick;
  try {
    quick = await api<Quick>(ROUTES.book + "/quick");
  } catch (error) {
    if (error instanceof ApiRequestError && error.code === "book_data_missing") return;
    throw error;
  }
  const { refs, names } = creatureReferences(snapshot);
  const required = new Set([...quick.conditions, ...quick.rules].map(link => link.ref));
  for (let offset = 0;; offset += 200) {
    const result = await api<{ items: Summary[]; hasMore: boolean }>(
      ROUTES.book + `/search?kind=condition,action&limit=200&offset=${offset}`);
    result.items.filter(row => row.kind === "condition" || row.source === "PHB")
      .forEach(row => required.add(row.ref));
    if (!result.hasMore) break;
  }
  for (const q of names) {
    const result = await api<{ items: Summary[] }>(ROUTES.book + "/search?" +
      new URLSearchParams({ q, kind: "creature", limit: "1" }));
    const match = result.items[0];
    if (match && normalizeReferenceQuery(match.name) === normalizeReferenceQuery(q)) refs.add(match.ref);
  }
  refs.forEach(ref => required.add(ref));
  linkedBookReferences(snapshot).forEach(ref => required.add(ref));
  const records: BookRecord[] = [];
  const keys = [...required];
  for (let start = 0; start < keys.length; start += 8) {
    for (const record of await Promise.all(keys.slice(start, start + 8).map(fetchRecord))) {
      if (record) records.push(record);
    }
  }
  await updateCache(preparedKey, empty, previous => {
    const selected = selectBookRecords([...records, ...previous.records], budget - 64 * 1024);
    const available = new Set(selected.map(record => record.ref));
    return {
      records: selected,
      quick: {
        conditions: quick.conditions.filter(link => available.has(link.ref)),
        rules: quick.rules.filter(link => available.has(link.ref)),
      },
      omitted: keys.filter(ref => !available.has(ref)).length,
    };
  });
}

export function rememberBookRecord(record: BookRecord) {
  if (!("caches" in globalThis)) return;
  void updateCache<BookRecord[]>(recentKey, [], previous =>
    selectBookRecords([record, ...previous], recentBudget, 50),
  ).catch(() => { /* Viewing still works when storage is unavailable or full. */ });
}

function summarize({ ref, name, kind, source, facets }: BookRecord): Summary {
  return { ref, name, kind, source, facets };
}

export function searchCachedBook(records: BookRecord[], params: URLSearchParams) {
  const kinds = (params.get("kind")?.split(",") ?? []) as BookKind[];
  const q = normalizeReferenceQuery(params.get("q") ?? "");
  const tokens = q.match(/[\p{L}\p{N}]+/gu) ?? [];
  const limit = Number(params.get("limit") ?? 25);
  const offset = Number(params.get("offset") ?? 0);
  const grouped = params.get("group") === "name";
  const candidates = records.filter(record => !kinds.length || kinds.includes(record.kind));
  let match: { records: BookRecord[]; alias: string; heading?: string } | undefined;
  for (const alias of referenceAliases(q, kinds)) {
    const found = candidates.filter(record => record.kind === alias.kind &&
      normalizeReferenceQuery(record.name) === normalizeReferenceQuery(alias.english) &&
      (!alias.heading || chapterHeadings((record.raw as { entries?: unknown })?.entries, Infinity)
        .some(link => link.name === alias.heading)));
    if (found.length) {
      match = { records: found, alias: alias.spanish, heading: alias.heading };
      break;
    }
  }
  const preferred = (record: BookRecord) => Number(["PHB", "MM", "DMG"].includes(record.source));
  const matches = (match?.records ?? candidates.filter(record => {
    if (!q) return true;
    const words = normalizeReferenceQuery(record.name).match(/[\p{L}\p{N}]+/gu) ?? [];
    return tokens.length > 0 && tokens.every(token => words.some(word => word.startsWith(token)));
  })).sort((a, b) => Number(normalizeReferenceQuery(b.name) === q) - Number(normalizeReferenceQuery(a.name) === q) ||
    preferred(b) - preferred(a) || a.name.localeCompare(b.name) || a.ref.localeCompare(b.ref));
  const items = matches.map((record): SearchItem => ({
    ...summarize(record), ...(match && { alias: match.alias, heading: match.heading }),
  }));
  const groups = new Map<string, SearchItem>();
  if (grouped) {
    for (const item of items) {
      const key = normalizeReferenceQuery(item.name);
      const existing = groups.get(key);
      if (existing) (existing.alternatives ??= []).push(item);
      else groups.set(key, item);
    }
  }
  const results = grouped ? [...groups.values()] : items;
  return { items: results.slice(offset, offset + limit), hasMore: results.length > offset + limit };
}

export async function cachedBookRequest(path: string) {
  const { pathname, searchParams } = new URL(path, location.origin);
  const prepared = await read(preparedKey, empty);
  if (pathname.endsWith("/quick")) return prepared.quick;
  const recent = await read<BookRecord[]>(recentKey, []);
  const records = [...new Map([...recent, ...prepared.records].map(record => [record.ref, record])).values()];
  if (pathname.endsWith("/availability")) return {
    records: records.length,
    creatures: records.filter(record => record.kind === "creature").length,
    conditions: records.filter(record => record.kind === "condition").length,
    rules: prepared.quick.rules.length,
    omitted: prepared.omitted,
  };
  if (pathname.endsWith("/record")) return records.find(record => record.ref === searchParams.get("ref"));
  if (pathname.endsWith("/search")) return searchCachedBook(records, searchParams);
}
