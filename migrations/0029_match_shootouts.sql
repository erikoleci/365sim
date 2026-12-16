-- The penalty shootout of a cup tie, kept kick by kick counts (settles the shootout markets; survives a restart).
CREATE TABLE IF NOT EXISTS match_shootouts (
  match_id     TEXT PRIMARY KEY,
  home_scored  INTEGER NOT NULL DEFAULT 0,
  away_scored  INTEGER NOT NULL DEFAULT 0,
  home_taken   INTEGER NOT NULL DEFAULT 0,
  away_taken   INTEGER NOT NULL DEFAULT 0,
  ended        BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at   BIGINT NOT NULL
);
