# V1 Living world

Open **World** in Manage or Table mode. **Campaign calendar** shows the current world date and opens its controls. An existing date stays free-form until the GM configures a calendar. Set the ordered month names and lengths and explicitly choose the starting date. From then on, the GM can set the date or advance it by a positive number of days. Switching back to free form from the UI retains the displayed date as text.

Open a faction or threat for its **Progress clocks**. Each entry supports multiple named clocks with 2 to 24 segments. The GM can advance or rewind a segment or archive the clock. History shows the before and after values and captures the world date when each clock action occurred. Calendar history is separate from the history on each entry. Calendar years have the same month lengths each year. Advancing time leaves clocks unchanged, and clocks are independent of existing threat checklists.

## Handoff for T1 sync

The server migration is exported from `migration.ts` and appended to the normal migration list. It creates empty tables and leaves existing campaign rows intact. These tables use the standard sync columns `id`, `created_at`, `updated_at`, `version` and `deleted_at`.

| Table | Fields after sync metadata | References and encoding |
| --- | --- | --- |
| `world_calendars` | `campaign_id`, `months` | ID equals campaign ID. `months` is JSON containing an ordered array of `{name, days}` or JSON `null` for free form. Missing row also means free form. |
| `world_clocks` | `campaign_id`, `entity_id`, `name`, `segments`, `filled` | Entity must be a faction or threat in the same campaign. Archived clocks use the standard tombstone. |
| `world_events` | `campaign_id`, `entity_id`, `clock_id`, `kind`, `world_date`, `detail` | Immutable history. Calendar events have null entity and clock IDs. Clock events reference their owning entity and clock, including archived clocks. `world_date` is a nullable display snapshot. `detail` is JSON validated per kind in `model.ts`. |

Continue to sync `campaigns.current_date` as nullable text. With a configured calendar it stores `year/month/day` using one-based month and day numbers. Otherwise it holds the legacy free-form value. The calendar endpoint returns the display label and structured date. A calendar action uses the campaign version as its concurrency token and commits calendar settings, campaign data, event and their change-log entries atomically. Consumers should apply the settings and corresponding campaign date together before exposing the new calendar state. On a pull, clock and event records must resolve their foreign keys after campaigns and entities have been applied. Preserve event IDs and snapshots and retain archived clocks as long as their events reference them.

Each V1 mutation goes through `recordChange` within the same transaction. The generic campaign PUT preserves the configured date when omitted and rejects changes to it. V1 currently uses the normal online API, with no offline command replay. If T1 adds offline mutations, route them through equivalent version checks and atomic event creation so an accepted replay records the change once.
