CREATE TABLE IF NOT EXISTS helpful (
  resource_id TEXT NOT NULL,
  voter TEXT NOT NULL,
  PRIMARY KEY (resource_id, voter)
) WITHOUT ROWID;
