export const sessionsMigration = `
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL REFERENCES campaigns(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    version INTEGER NOT NULL,
    deleted_at TEXT,
    data TEXT NOT NULL
  );
  CREATE INDEX sessions_campaign ON sessions(campaign_id, id);
`;
