const sync = `
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT`;

export const worldClockMigration = `
  CREATE TABLE world_calendars (${sync},
    campaign_id TEXT NOT NULL UNIQUE REFERENCES campaigns(id),
    months TEXT NOT NULL
  );

  CREATE TABLE world_clocks (${sync},
    campaign_id TEXT NOT NULL REFERENCES campaigns(id),
    entity_id TEXT NOT NULL REFERENCES entities(id),
    name TEXT NOT NULL,
    segments INTEGER NOT NULL CHECK (segments BETWEEN 2 AND 24),
    filled INTEGER NOT NULL CHECK (filled BETWEEN 0 AND segments)
  );
  CREATE INDEX world_clocks_entity ON world_clocks(campaign_id, entity_id, id);

  CREATE TABLE world_events (${sync},
    campaign_id TEXT NOT NULL REFERENCES campaigns(id),
    entity_id TEXT REFERENCES entities(id),
    clock_id TEXT REFERENCES world_clocks(id),
    kind TEXT NOT NULL,
    world_date TEXT,
    detail TEXT NOT NULL
  );
  CREATE INDEX world_events_scope ON world_events(campaign_id, entity_id, created_at);
`;
