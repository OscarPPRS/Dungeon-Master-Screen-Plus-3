import { onCampaignChange } from "./changes.js";
import type { LiveDraftState, openLiveStore } from "./live.js";
import type { LiveRecord, LiveTable, StoredCampaign } from "./types.js";

export type LiveStatus = "idle" | "saving" | "offline" | "error";
type LiveStore = Awaited<ReturnType<typeof openLiveStore>>;
type Rows = Record<string, LiveRecord>;

export interface LiveHubState {
  /** Undefined until the first local read completes. */
  snapshot?: StoredCampaign;
  status: LiveStatus;
  /** Edits the server has not confirmed and will still be sent. */
  pending: number;
  /** Edits on screen that are not in the local store yet, by `table/id`. */
  unsaved: Rows;
}

const RETRY_MS = 5_000;
const CLOSE_GRACE_MS = 1_000;
const NO_ROWS: Rows = {};
const hubs = new Map<string, LiveHub>();

const sendable = (state: StoredCampaign) =>
  Object.values(state.live ?? {}).filter(draft => !(draft as LiveDraftState).issue).length;

/** Keeps the drafts that did not change so their readers skip work. */
function sameDrafts(previous: StoredCampaign["live"] = {}, next: StoredCampaign["live"] = {}) {
  const drafts: NonNullable<StoredCampaign["live"]> = {};
  let changed = Object.keys(previous).length !== Object.keys(next).length;
  for (const [key, draft] of Object.entries(next)) {
    const old = previous[key];
    const same = old && old.revision === draft.revision && old.record.version === draft.record.version &&
      (old as LiveDraftState).issue?.kind === (draft as LiveDraftState).issue?.kind;
    drafts[key] = same ? old : draft;
    if (!same) changed = true;
  }
  return changed ? drafts : previous;
}

/**
 * The one reader and sender of a campaign's local copy in this tab. It reads only the records a committed write
 * names (from this or another tab), and all of them when the tab is shown again. Its retry timer runs only while
 * something is waiting to be sent, so an idle Table screen does no work.
 */
export class LiveHub {
  state: LiveHubState = { status: "idle", pending: 0, unsaved: NO_ROWS };
  private opening?: Promise<LiveStore>;
  private listeners = new Set<() => void>();
  private refs = 0;
  private reading?: Promise<void>;
  /** Records to read next; "all" for the whole copy. */
  private stale: Set<string> | "all" | undefined;
  private sending?: Promise<void>;
  private retry?: ReturnType<typeof setTimeout>;
  private writes: Promise<unknown> = Promise.resolve();
  private failedSaves = new Map<string, () => Promise<void>>();
  private lastEdit = 0;
  private views = new Map<LiveTable, { snapshot?: StoredCampaign; unsaved: Rows; rows: Rows }>();
  private stops: Array<() => void> = [];
  private closed = false;

  constructor(readonly campaignId: string) {
    this.stops.push(onCampaignChange(change => {
      if (change.campaignId === campaignId) void this.refresh(change.records);
    }));
    if (typeof document !== "undefined") {
      const online = () => { void this.flush(); };
      const shown = () => {
        if (document.visibilityState === "visible") void this.refresh().then(online);
      };
      window.addEventListener("online", online);
      document.addEventListener("visibilitychange", shown);
      this.stops.push(() => {
        window.removeEventListener("online", online);
        document.removeEventListener("visibilitychange", shown);
      });
    }
    void this.refresh().then(() => this.flush());
  }

  /** Opened on first use and again after a failure; opening also recovers edits journaled by a closed page. */
  store(): Promise<LiveStore> {
    this.opening ??= import("./live.js").then(({ openLiveStore }) => openLiveStore(this.campaignId))
      .catch(error => { this.opening = undefined; throw error; });
    return this.opening;
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** What the table shows right now: server copy, then unconfirmed edits, then edits still being saved. */
  rows(table: LiveTable): Rows {
    const { snapshot, unsaved } = this.state;
    const view = this.views.get(table);
    if (view && view.snapshot === snapshot && view.unsaved === unsaved) return view.rows;
    const next: Rows = {};
    for (const item of Object.values(snapshot?.records ?? {})) {
      if (item.table === table && item.record.deletedAt === null) next[item.record.id] = item.record as unknown as LiveRecord;
    }
    for (const draft of Object.values(snapshot?.live ?? {})) if (draft.table === table) next[draft.record.id] = draft.record;
    for (const [key, row] of Object.entries(unsaved)) if (key.startsWith(table + "/")) next[row.id] = row;
    const previous = view?.rows ?? NO_ROWS;
    let changed = Object.keys(previous).length !== Object.keys(next).length;
    for (const [id, row] of Object.entries(next)) {
      const old = previous[id];
      if (old && (old === row || (old.version === row.version && old.updatedAt === row.updatedAt &&
          JSON.stringify(old) === JSON.stringify(row)))) next[id] = old;
      else changed = true;
    }
    const rows = changed ? next : previous;
    this.views.set(table, { snapshot, unsaved, rows });
    return rows;
  }

  /** Stamps an edit with a time later than every earlier one, so the newest always wins. */
  stamp() {
    this.lastEdit = Math.max(this.lastEdit + 1, Date.now());
    return new Date(this.lastEdit).toISOString();
  }

  /** Shows `row` at once and saves it in order. A failed save stays on screen and is tried again. */
  edit(table: LiveTable, row: LiveRecord, create: boolean, saved: () => void): Promise<void> {
    const key = table + "/" + row.id;
    this.failedSaves.delete(key);
    this.set({ unsaved: { ...this.state.unsaved, [key]: row } });
    const save = () => this.enqueue(async store => {
      await store.queue(table, row, create);
      saved();
      // The commit has already asked for this read.
      await this.reading;
      if (this.state.unsaved[key] !== row) return;
      this.failedSaves.delete(key);
      this.forget(key);
    });
    const write = save();
    void write.then(() => this.flush(), () => {
      if (this.state.unsaved[key] !== row) return;
      this.failedSaves.set(key, save);
      this.schedule();
    });
    return write;
  }

  /** Drops an edit that is not saved yet from the screen and from the retries. */
  forget(key: string) {
    this.failedSaves.delete(key);
    if (!(key in this.state.unsaved)) return;
    const { [key]: _, ...unsaved } = this.state.unsaved;
    this.set({ unsaved });
  }

  /** Runs local writes one at a time across every reader of the campaign. */
  enqueue<T>(work: (store: LiveStore) => Promise<T>, reportFailure = true): Promise<T> {
    const job = this.writes.then(async () => work(await this.store()));
    this.writes = job.catch(() => { if (reportFailure) this.set({ status: "error" }); });
    return job;
  }

  /** Runs `work` with nothing being sent, and holds the next send until it ends. */
  async exclusive<T>(work: (store: LiveStore) => Promise<T>): Promise<T> {
    while (this.sending) await this.sending;
    return this.enqueue(work, false);
  }

  /** Resolves when the reads asked for so far are on screen. */
  settled(): Promise<void> {
    return this.reading ?? Promise.resolve();
  }

  refresh(records?: readonly string[]): Promise<void> {
    if (!records || !this.state.snapshot) this.stale = "all";
    else if (this.stale !== "all") this.stale = new Set([...this.stale ?? [], ...records]);
    this.reading ??= (async () => {
      try {
        while (this.stale && !this.closed) {
          const keys = this.stale === "all" ? undefined : [...this.stale];
          this.stale = undefined;
          const read = await (await this.store()).read(keys);
          const previous = this.state.snapshot;
          if (keys && previous) {
            const merged = keys.length ? { ...previous.records } : previous.records;
            for (const key of keys) {
              const item = read.records[key];
              if (item) merged[key] = item;
              else delete merged[key];
            }
            read.records = merged;
          }
          read.live = sameDrafts(previous?.live, read.live);
          const pending = sendable(read);
          this.set({ snapshot: read, pending });
          if (pending) this.schedule();
        }
      } catch {
        this.stale = "all";
        this.set({ status: "error" });
        this.schedule();
      } finally {
        this.reading = undefined;
      }
    })();
    return this.reading;
  }

  /** Sends what is waiting. Does nothing when there is nothing to send. */
  flush(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.sending ??= (async () => {
      try {
        for (const [key, save] of [...this.failedSaves]) {
          this.failedSaves.delete(key);
          await save().catch(error => { this.failedSaves.set(key, save); throw error; });
        }
        await this.writes;
        const store = await this.store();
        while (sendable(await store.read([]))) {
          this.set({ status: "saving" });
          await store.flush();
        }
        if (this.stale) await this.refresh([]);
        this.set({ status: "idle" });
      } catch (error) {
        this.set({ status: error instanceof TypeError || (typeof navigator !== "undefined" && navigator.onLine === false) ? "offline" : "error" });
        this.schedule();
      } finally {
        this.sending = undefined;
      }
    })();
    return this.sending;
  }

  private schedule() {
    if (this.retry || this.closed) return;
    this.retry = setTimeout(() => {
      this.retry = undefined;
      void this.flush();
    }, RETRY_MS);
  }

  private set(change: Partial<LiveHubState>) {
    if (this.closed) return;
    const keys = Object.keys(change) as (keyof LiveHubState)[];
    if (keys.every(key => this.state[key] === change[key])) return;
    this.state = { ...this.state, ...change };
    for (const listener of [...this.listeners]) listener();
  }

  acquire() {
    this.refs++;
    return () => {
      if (--this.refs > 0) return;
      // Changing page unmounts one reader before mounting the next: keep the copy in memory meanwhile.
      setTimeout(() => {
        if (this.refs > 0 || this.closed) return;
        void Promise.allSettled([this.writes, this.sending, this.reading]).then(() => {
          if (this.refs > 0 || this.closed) return;
          this.closed = true;
          hubs.delete(this.campaignId);
          clearTimeout(this.retry);
          for (const stop of this.stops) stop();
          void this.opening?.then(store => store.close(), () => {});
        });
      }, CLOSE_GRACE_MS);
    };
  }
}

/** The campaign's hub. Call `acquire` right away and release it when done. */
export function liveHub(campaignId: string) {
  let hub = hubs.get(campaignId);
  if (!hub) hubs.set(campaignId, hub = new LiveHub(campaignId));
  return hub;
}

/** The hub if someone already holds it, without opening anything. Safe while rendering. */
export const openHub = (campaignId: string) => hubs.get(campaignId);
