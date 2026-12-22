-- Odds trim per admin (owner's decision 21.12.2026): the owner decides which admins have the two buttons (allowed), the admin
-- picks a level for his own players: 0 = off, 1 = -0.03, 2 = -0.06 on every price. Players are never told.
CREATE TABLE IF NOT EXISTS admin_odds_trim (
  admin_id   TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  allowed    BOOLEAN NOT NULL DEFAULT FALSE,
  level      SMALLINT NOT NULL DEFAULT 0 CHECK (level IN (0, 1, 2)),
  updated_at BIGINT NOT NULL DEFAULT 0
);
