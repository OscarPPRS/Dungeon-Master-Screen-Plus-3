/**
 * Schema migrations, applied in order and tracked with `PRAGMA user_version`.
 * Rules for every agent:
 * - Never edit a migration that is already on `main`; append a new one.
 * - Every synced table has the SyncFields columns (id, created_at, updated_at, version, deleted_at)
 *   and its writes go through `recordChange` so T1 can sync them.
 * - Type-specific entity fields live in the JSON `data` column, validated by @dmsp/shared.
 */
const SYNC_COLUMNS = `
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT`;

export const MIGRATIONS: string[] = [
  // 1 — core world model (A0)
  `
  CREATE TABLE change_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    table_name TEXT NOT NULL,
    record_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    changed_at TEXT NOT NULL
  );
  CREATE INDEX change_log_record ON change_log(table_name, record_id);

  CREATE TABLE campaigns (${SYNC_COLUMNS},
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    current_date TEXT
  );

  CREATE TABLE entities (${SYNC_COLUMNS},
    campaign_id TEXT NOT NULL REFERENCES campaigns(id),
    type TEXT NOT NULL,
    name TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    image_asset_id TEXT,
    tags TEXT NOT NULL DEFAULT '[]',
    parent_id TEXT REFERENCES entities(id),
    data TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX entities_campaign_type ON entities(campaign_id, type);
  CREATE INDEX entities_parent ON entities(parent_id);

  -- Derived from entity bodies on every save (not synced; rebuilt locally).
  CREATE TABLE mentions (
    source_id TEXT NOT NULL REFERENCES entities(id),
    target_kind TEXT NOT NULL CHECK (target_kind IN ('entity','book')),
    target TEXT NOT NULL,
    label TEXT NOT NULL
  );
  CREATE INDEX mentions_target ON mentions(target_kind, target);
  CREATE INDEX mentions_source ON mentions(source_id);

  CREATE TABLE name_cultures (${SYNC_COLUMNS},
    campaign_id TEXT NOT NULL REFERENCES campaigns(id),
    name TEXT NOT NULL,
    lists TEXT NOT NULL DEFAULT '{}',
    used TEXT NOT NULL DEFAULT '[]'
  );

  CREATE TABLE assets (${SYNC_COLUMNS},
    campaign_id TEXT NOT NULL REFERENCES campaigns(id),
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    byte_size INTEGER NOT NULL
  );
  `,
];
