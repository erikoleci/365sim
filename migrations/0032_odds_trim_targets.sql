-- Per agent / per player odds trim (owner 22.12.2026): the admin who has the buttons chooses WHO gets -0.03 / -0.06.
-- No row = "as the level above" (player -> agent -> admin general level); a row with level 0 = off for that one.
CREATE TABLE IF NOT EXISTS odds_trim_targets (
  target_id  TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  level      SMALLINT NOT NULL CHECK (level IN (0, 1, 2)),
  set_by     TEXT,
  updated_at BIGINT NOT NULL DEFAULT 0
);
