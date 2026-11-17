CREATE TABLE records (
  table_name TEXT NOT NULL,
  id TEXT NOT NULL,
  project_id TEXT,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  rev INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (table_name, id)
);

CREATE INDEX idx_records_rev ON records (rev);
CREATE INDEX idx_records_project_id ON records (project_id);

CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

INSERT INTO meta (key, value) VALUES ('rev', 0);
