import { useEffect, useMemo, useState } from "react";
import { journalLiveEdit, type LiveDraftState, type LiveIssue } from "./live.js";
import type { LiveHub } from "./live-hub.js";
import type { LiveRecord, LiveTable } from "./types.js";
import { useLiveHub } from "./use-hub.js";

const unavailable = () => new Error("Live store unavailable.");
const NO_ROWS = {};

/** Rows of a live table (server copy plus local edits) and the ways to change them, offline too. */
export function useLiveRecords<T extends LiveRecord>(campaignId: string, table: LiveTable, online?: readonly T[]) {
  const { hub, snapshot, status } = useLiveHub(campaignId);
  const rowsOf = (from?: LiveHub) => (from?.rows(table) ?? NO_ROWS) as Record<string, T>;
  const { pending, issues, drafts } = useMemo(() => {
    const issues: Record<string, LiveIssue> = {};
    const drafts: Record<string, LiveDraftState> = {};
    for (const item of Object.values(snapshot?.live ?? {}) as LiveDraftState[]) {
      if (item.table !== table) continue;
      drafts[item.record.id] = item;
      if (item.issue) issues[item.record.id] = item.issue;
    }
    return { issues, drafts, pending: Object.keys(drafts).length - Object.keys(issues).length };
  }, [snapshot?.live, table]);

  useEffect(() => {
    if (hub && online?.length) void hub.enqueue(store => store.remember(table, online)).catch(() => {});
  }, [hub, online, table]);

  function update(row: T, create = false) {
    if (!hub) return Promise.reject(unavailable());
    const next = { ...row, version: rowsOf(hub)[row.id]?.version ?? row.version, updatedAt: hub.stamp() };
    return hub.edit(table, next, create, journalLiveEdit(table, next, create));
  }

  function discard(id: string) {
    if (!hub) return Promise.reject(unavailable());
    hub.forget(table + "/" + id);
    return hub.enqueue(store => store.discard(table, id)).then(() => hub.settled());
  }

  /** Deletes a record on the server and here. One the server never received, or no longer has, is only dropped locally. */
  async function erase(id: string, send: (row: T) => Promise<T>) {
    if (!hub) throw unavailable();
    const key = table + "/" + id;
    await hub.exclusive(async store => {
      const saved = await store.read([key]);
      const draft = saved.live?.[key] as LiveDraftState | undefined;
      const row = (saved.records[key]?.record ?? rowsOf(hub)[id]) as T | undefined;
      if (row && draft?.issue?.kind === "not_found") {
        await store.remember(table, [{ ...row, version: row.version + 1, deletedAt: new Date().toISOString() }]);
      } else if (row && !draft?.create) await store.remember(table, [await send(row)]);
      await store.discard(table, id);
    });
    hub.forget(key);
    await hub.settled();
  }

  return {
    records: rowsOf(hub),
    /** `current.current` always holds the newest rows, also between two edits of the same render. */
    current: { get current() { return rowsOf(hub); } },
    pending, status, issues, drafts, update, discard, erase,
  };
}

/**
 * Pending count for display. Online, each edit is queued for a few milliseconds before it is sent; only show the
 * badge when the device is offline or a change has stayed queued for `delay` ms, so it never flickers.
 */
export function useSettledPending(pending: number, status: "idle" | "saving" | "offline" | "error", delay = 1500) {
  const [settled, setSettled] = useState(0);
  useEffect(() => {
    if (!pending) { setSettled(0); return; }
    if (status === "offline" || status === "error") { setSettled(pending); return; }
    const timer = window.setTimeout(() => setSettled(pending), delay);
    return () => window.clearTimeout(timer);
  }, [pending, status, delay]);
  return Math.min(settled, pending);
}
