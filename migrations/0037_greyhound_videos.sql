-- Greyhound races on recorded videos. A video is one real race whose finishing order the super admin has written down once.
CREATE TABLE IF NOT EXISTS greyhound_videos (
  id BIGSERIAL PRIMARY KEY,
  file TEXT NOT NULL UNIQUE,              -- random name inside GREYHOUND_DIR, never guessable
  title TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',        -- who the video comes from / who gave the permission to use it
  finish INTEGER[] NOT NULL DEFAULT '{}', -- trap numbers 1-6 in the order they finished
  start_ms INTEGER NOT NULL DEFAULT 0,    -- the part of the file that is played
  end_ms INTEGER NOT NULL DEFAULT 0,
  size_bytes BIGINT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT false,
  created_at BIGINT NOT NULL
);
-- One shared race per round. The pool (every video with its chance) is fixed before betting opens; the video is drawn after it closes.
CREATE TABLE IF NOT EXISTS greyhound_races (
  round BIGINT PRIMARY KEY,
  pool JSONB,                             -- emptied when the video is drawn: every bet keeps its own odds
  chances JSONB NOT NULL,
  picked JSONB,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS casino_rounds_greyhounds_open_idx ON casino_rounds (user_id) WHERE game = 'greyhounds' AND status = 'PLAYING';
