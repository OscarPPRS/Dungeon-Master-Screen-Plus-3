/** Tables whose rows carry a `campaign_id` column. `campaigns` is scoped by its own `id`. */
export const CAMPAIGN_SCOPED_TABLES = [
  "entities", "name_cultures", "assets", "maps", "map_versions", "map_markers",
  "random_tables", "combats", "sessions", "world_calendars", "world_clocks", "world_events",
] as const;

/**
 * Additive scope column for the change log. Entries whose record still exists are backfilled; the rest
 * keep a NULL scope and are read by every campaign. Merged: never edit, not even through the list above
 * (a new synced table gets its scope from `recordChange`, not from this backfill).
 */
export const changeLogScopeMigration = `
  ALTER TABLE change_log ADD COLUMN campaign_id TEXT;
  UPDATE change_log SET campaign_id = record_id WHERE table_name = 'campaigns';
  ${[
    "entities", "name_cultures", "assets", "maps", "map_versions", "map_markers",
    "random_tables", "combats", "sessions", "world_calendars", "world_clocks", "world_events",
  ].map(table => `UPDATE change_log SET campaign_id =
    (SELECT campaign_id FROM ${table} WHERE ${table}.id = change_log.record_id)
    WHERE table_name = '${table}';`).join("\n  ")}
  CREATE INDEX change_log_campaign ON change_log(campaign_id, seq);
`;
