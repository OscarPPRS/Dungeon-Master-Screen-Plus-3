import { combatMigration } from "../features/combat/migration.js";
import { sessionsMigration } from "../features/sessions/migration.js";
import { worldClockMigration } from "../features/world-clock/migration.js";
import { changeLogScopeMigration } from "../sync/migration.js";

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
  // 2 — campaign maps
  `
  ALTER TABLE assets ADD COLUMN width INTEGER;
  ALTER TABLE assets ADD COLUMN height INTEGER;

  CREATE TABLE maps (${SYNC_COLUMNS},
    campaign_id TEXT NOT NULL REFERENCES campaigns(id),
    name TEXT NOT NULL,
    location_entity_id TEXT REFERENCES entities(id),
    sort INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX maps_campaign ON maps(campaign_id, id);

  CREATE TABLE map_versions (${SYNC_COLUMNS},
    campaign_id TEXT NOT NULL REFERENCES campaigns(id),
    map_id TEXT NOT NULL REFERENCES maps(id),
    name TEXT NOT NULL,
    asset_id TEXT NOT NULL REFERENCES assets(id),
    width INTEGER NOT NULL CHECK (width > 0),
    height INTEGER NOT NULL CHECK (height > 0),
    sort INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX map_versions_map ON map_versions(campaign_id, map_id, id);

  CREATE TABLE map_markers (${SYNC_COLUMNS},
    campaign_id TEXT NOT NULL REFERENCES campaigns(id),
    map_id TEXT NOT NULL REFERENCES maps(id),
    kind TEXT NOT NULL CHECK (kind IN ('entity', 'party', 'note')),
    entity_id TEXT REFERENCES entities(id),
    label TEXT NOT NULL DEFAULT '',
    icon TEXT NOT NULL DEFAULT '',
    x REAL NOT NULL CHECK (x BETWEEN 0 AND 1),
    y REAL NOT NULL CHECK (y BETWEEN 0 AND 1),
    child_map_id TEXT REFERENCES maps(id),
    hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1))
  );
  CREATE INDEX map_markers_map ON map_markers(campaign_id, map_id, id);
  CREATE INDEX map_markers_child ON map_markers(campaign_id, child_map_id);
  `,
  // 3 - random tables (G1)
  `
  CREATE TABLE random_tables (${SYNC_COLUMNS},
    campaign_id TEXT REFERENCES campaigns(id),
    name TEXT NOT NULL,
    entries TEXT NOT NULL
  );
  CREATE INDEX random_tables_campaign ON random_tables(campaign_id, id);
  `,
  // 4 - campaign combats (C1)
  combatMigration,
  // 5 - campaign sessions (S1)
  sessionsMigration,
  // 6 - markers scoped to an image version
  `
  ALTER TABLE map_markers ADD COLUMN map_version_id TEXT REFERENCES map_versions(id);
  CREATE INDEX map_markers_version ON map_markers(map_version_id);
  `,
  worldClockMigration,
  // 8 - real-world scale of a map, for the distance ruler
  `
  ALTER TABLE maps ADD COLUMN scale_width REAL CHECK (scale_width > 0);
  ALTER TABLE maps ADD COLUMN scale_unit TEXT NOT NULL DEFAULT 'mi' CHECK (scale_unit IN ('mi', 'km'));
  `,
  // 9 - change log scoped by campaign
  changeLogScopeMigration,
];
