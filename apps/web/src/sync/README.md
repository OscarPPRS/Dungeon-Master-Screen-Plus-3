# Campaign sync

Table mode imports `openCampaignSync` and the exported types from `apps/web/src/sync/index.ts`.

```ts
const sync = await openCampaignSync(campaignId);
const cached = await sync.read();
const sessions = Object.values(cached.records)
  .filter(item => item.table === "sessions" && item.record.deletedAt === null);

await sync.enqueue({ kind: "update", id: sessionId, version: cachedVersion, data: editedSession });
const state = await sync.sync();
sync.close();
```

- Open one handle per active campaign and close it after its outstanding calls finish. IndexedDB is scoped to the current origin and stores each campaign under its UUID. A browser or origin change starts with an empty cache. `cursor === undefined` means the campaign has never been fetched.
- Render cached state immediately and call `sync()` when entering the campaign, reconnecting or requesting a refresh. It downloads server changes, sends eligible queued operations and downloads their results. Concurrent calls on one handle share a run. A rejected call can leave a partially refreshed cache and durable drafts. Call `read()` again to show current local state.
- Records are keyed by `table/id`. Tombstones stay in the cache. Hide a campaign and its children when the campaign is deleted. Otherwise show active records and apply any parent filtering the normal feature uses. The cache and cursor are committed together after each downloaded page.
- `pending` contains independent session drafts. The UI can render them over the confirmed cache, expose their status and preserve the original payload for review. Each session can have one queued operation. `enqueue()` resolves after the IndexedDB transaction completes.
- `resolve(operationId, "retry")` re-enables an unconfirmed operation with its original UUID or expected version. After a lost response, replay may report a conflict if the original write committed. Compare the draft with the refreshed record before deciding whether anything remains to be applied.
- For a conflict, rejection or invalid checkpoint, present the cached server record and the retained draft. Pass a revised mutation to `resolve(operationId, mutation)` to atomically replace the failed draft. An update or delete needs the currently cached version. Use `resolve(operationId, "discard")` only when the user chooses to drop the draft.
- Create supplies a client-generated UUID and a name, with optional status and prep. Update supplies the name, status, all eight prep fields and the expected version. Delete supplies the expected version. These go through the ordinary session routes. The queue retains attempts with unknown outcomes and relies on those routes' duplicate-ID and version guards to prevent duplicate writes. If the browser stops before recording the result, the next sync can replay the operation under the same guards.
- Use the exported `newSessionId()` to generate IDs on tablets served over LAN HTTP. If the shell uses a service worker, keep the sync feed and session writes on the network path.

## Pull protocol

`GET /api/v1/sync/changes?campaignId=<uuid>` returns `{ cursor, hasMore, items }`. The initial response is a full campaign snapshot, including tombstones, taken with the cursor in one SQLite read transaction. It contains campaigns, entities, name cultures, asset metadata, maps, map versions, map markers, campaign random tables, combats and sessions.

Subsequent requests append `&since=<cursor>` and optionally `&limit=<1–500>` (default 200). Pass the opaque cursor back verbatim. Each page reads up to `limit` log entries of the campaign (plus the few without a known campaign) and returns the current record bodies, so catching up costs requests in proportion to the campaign's own changes. The last page moves the cursor to the log head. A page may be empty and still advance the cursor. A record can repeat across pages and can already include a later logged change. The cursor fingerprints the log head observed with those bodies as well as binding the scan position to the campaign. Continue while `hasMore` is true. A null cursor means the database had no logged writes and the next request must take another snapshot.

A missing or mismatched checkpoint returns `409 sync_cursor_invalid`. The client replaces its confirmed cache only after successfully downloading a new snapshot, then marks retained operations for review. If the campaign is missing on the server, the error is surfaced and local state stays available. A soft-deleted campaign still has a tombstone and can be synchronized. Physical row changes outside `recordChange` and manual edits of the log are outside the replication contract.

Every log entry stores the campaign of its record (`change_log.campaign_id`, migration 9). `recordChange` reads it from the row, so call it after writing the row, in the same transaction. Cursors issued before that migration stay valid.

## Local copy

IndexedDB `dmsp-campaign-sync`, version 2 (`store.ts`): `campaigns` holds the cursor, counters and queued operations, `records` one row per record and `live` one row per unconfirmed edit. Version 1 kept a campaign in a single object; the upgrade moves everything in one transaction, and if it fails the old database stays as it was. An older build cannot open a version 2 database. `storeCampaign` takes the record keys an action needs, so an edit in combat touches its own row only.

`useLiveRecords`, `useSavedCampaign` and `useSavedRecord` share one `LiveHub` per campaign (`live-hub.ts`). It reads the records named by a committed write in this tab or another, and all of them when the tab is shown again. Its 5 s retry runs only while an edit is waiting. Unchanged rows keep their identity. Edits appear at once; one the device could not store stays on screen and is stored on a later try.

When the server's checkpoint is gone (a restored database), live edits stop treating the old copy as their common ancestor for `log`, `loot` and `improvised`, so notes the server lost are sent again instead of being read as deleted.

## Scope

Writes offline are limited to session creation, editing and soft deletion. Sessions also carry the loot ledger (`loot`) and improvised NPCs (`improvised`); the server creates each improvised NPC as an `npc` entity with the same id when the session update arrives, so an NPC made offline reaches the world on reconnect. On a live conflict `log`, `loot` and `improvised` are merged by id. Campaign, entity, name-culture, map, asset, random-table and combat mutations, generator actions and file uploads still require their normal online routes. The cache excludes global random tables, derived mention data, asset files and tiles, and the 5e reference dataset. The initial snapshot is sent in one response and IndexedDB stores one copy per campaign. App shell, scheduling, connection status and conflict UI belong to T2.
