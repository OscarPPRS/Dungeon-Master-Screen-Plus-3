import { useEffect, useRef, useState } from "react";
import { journalLiveEdit, openLiveStore } from "./live.js";
import type { LiveRecord, LiveTable } from "./types.js";

export function useLiveRecords<T extends LiveRecord>(campaignId: string, table: LiveTable, online?: readonly T[]) {
  const [records, setRecords] = useState<Record<string, T>>({});
  const [pending, setPending] = useState(0);
  const [status, setStatus] = useState<"idle" | "saving" | "offline" | "error">("idle");
  const current = useRef(records);
  const lastEdit = useRef(0);
  const optimistic = useRef<Record<string, T>>({});
  const active = useRef<{
    store: ReturnType<typeof openLiveStore>;
    writes: Promise<unknown>;
    syncing?: Promise<void>;
    refresh: () => Promise<void>;
    flush: () => void;
  }>();

  useEffect(() => {
    let mounted = true;
    const store = openLiveStore(campaignId);
    const connection: NonNullable<typeof active.current> = {
      store,
      writes: Promise.resolve(),
      async refresh() {
        const snapshot = await (await store).read();
        if (!mounted) return;
        const rows: Record<string, T> = {};
        for (const item of Object.values(snapshot.records)) {
          if (item.table === table && item.record.deletedAt === null) rows[item.record.id] = item.record as unknown as T;
        }
        const drafts = Object.values(snapshot.live ?? {}).filter(item => item.table === table);
        for (const item of drafts) rows[item.record.id] = item.record as T;
        current.current = { ...rows, ...optimistic.current };
        setRecords(current.current);
        setPending(drafts.length);
      },
      flush() {
        if (connection.syncing || !mounted) return;
        connection.syncing = (async () => {
          try {
            await connection.writes;
            const db = await store;
            if (Object.keys((await db.read()).live ?? {}).length) {
              if (mounted) setStatus("saving");
              await db.flush();
              if (mounted) setStatus("idle");
            }
          } catch (error) {
            if (mounted) setStatus(error instanceof TypeError || !navigator.onLine ? "offline" : "error");
          } finally {
            connection.syncing = undefined;
            if (mounted) void connection.refresh().catch(() => { if (mounted) setStatus("error"); });
          }
        })();
      },
    };
    active.current = connection;
    connection.flush();
    const interval = window.setInterval(connection.flush, 5000);
    window.addEventListener("online", connection.flush);
    return () => {
      mounted = false;
      window.clearInterval(interval);
      window.removeEventListener("online", connection.flush);
      active.current = undefined;
      void Promise.allSettled([connection.writes, connection.syncing]).then(() => store.then(db => db.close(), () => {}));
    };
  }, [campaignId, table]);

  useEffect(() => {
    const connection = active.current;
    if (!connection || !online) return;
    let mounted = true;
    void connection.store.then(db => db.remember(table, online)).then(connection.refresh).catch(() => {
      if (mounted) setStatus("error");
    });
    return () => { mounted = false; };
  }, [online, table]);

  function update(row: T, create = false) {
    const connection = active.current;
    if (!connection) return Promise.reject(new Error("Live store unavailable."));
    lastEdit.current = Math.max(lastEdit.current + 1, Date.now());
    const next = { ...row, version: current.current[row.id]?.version ?? row.version, updatedAt: new Date(lastEdit.current).toISOString() };
    const clearJournal = journalLiveEdit(table, next, create);
    optimistic.current[row.id] = next;
    current.current = { ...current.current, [row.id]: next };
    setRecords(current.current);
    const write = connection.writes.then(async () => {
      const db = await connection.store;
      await db.queue(table, next, create);
      clearJournal();
      if (optimistic.current[row.id] === next) delete optimistic.current[row.id];
      await connection.refresh();
    });
    connection.writes = write.catch(() => { if (active.current === connection) setStatus("error"); });
    void write.then(connection.flush, () => {});
    return write;
  }

  return { records, current, pending, status, update };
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
