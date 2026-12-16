-- 365Scores (Apify Actor superapis/365scores): an ADDITIONAL verification / data-recovery provider.
-- Its data lives in its own tables and never writes into matches_cache, match_events, live_statistics or any betting table,
-- so it cannot change what the existing settlement rules decide. Internal match ids (matches_cache.id) and 365Scores ids are
-- kept apart: the only bridge is scores365_links.

-- One row per 365Scores match seen by the synchroniser.
CREATE TABLE IF NOT EXISTS scores365_matches (
  external_id BIGINT PRIMARY KEY,
  sport_id INTEGER,
  competition_id BIGINT,
  competition_name TEXT,
  country_name TEXT,
  home_team_id BIGINT,
  home_team TEXT,
  away_team_id BIGINT,
  away_team TEXT,
  start_time TIMESTAMPTZ,
  status_kind TEXT NOT NULL DEFAULT 'UNKNOWN',
  status_source TEXT,
  status_text TEXT,
  status_group INTEGER,
  minute TEXT,
  home_score INTEGER,
  away_score INTEGER,
  home_penalties INTEGER,
  away_penalties INTEGER,
  stats_json JSONB,
  lineups_json JSONB,
  first_seen_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  list_seen_at BIGINT,
  details_synced_at BIGINT,
  stats_synced_at BIGINT,
  lineups_synced_at BIGINT,
  finished_seen_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_scores365_matches_start ON scores365_matches (start_time);
CREATE INDEX IF NOT EXISTS idx_scores365_matches_status ON scores365_matches (status_kind);

-- Bridge between an internal match (matches_cache.id) and a 365Scores match. No foreign key on purpose: finished matches
-- leave matches_cache after about a week, the link (and the verification it allows) must survive that.
--   state AUTO     = linked by the matcher (both teams + kick-off + uniqueness, see providers/365scores/matcher.js)
--   state MANUAL   = linked or confirmed by an admin; never changed by the matcher
--   state REJECTED = an admin said "not the same match"; the matcher will not propose it again
CREATE TABLE IF NOT EXISTS scores365_links (
  match_id TEXT PRIMARY KEY,
  external_id BIGINT NOT NULL,
  state TEXT NOT NULL DEFAULT 'AUTO',
  method TEXT,
  confidence REAL,
  league TEXT,
  competition_id BIGINT,
  linked_at BIGINT NOT NULL,
  linked_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_scores365_links_external ON scores365_links (external_id);

-- Learned identifier maps (only from MANUAL or high-confidence AUTO links), used as extra evidence when matching:
-- a 365Scores team id that has already been confirmed for one of our normalised team names, and a 365Scores competition id
-- confirmed for one of our league keys.
CREATE TABLE IF NOT EXISTS scores365_team_map (
  team_id BIGINT NOT NULL,
  norm_name TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 1,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (team_id, norm_name)
);
CREATE TABLE IF NOT EXISTS scores365_competition_map (
  league TEXT NOT NULL,
  competition_id BIGINT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 1,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (league, competition_id)
);

-- Match incidents reported by 365Scores (goals, cards, substitutions...). The UNIQUE key makes a re-sync idempotent: the same
-- incident is never stored twice.
CREATE TABLE IF NOT EXISTS scores365_events (
  id SERIAL PRIMARY KEY,
  external_id BIGINT NOT NULL,
  event_key TEXT NOT NULL,
  type TEXT NOT NULL,
  side TEXT,
  minute INTEGER,
  player TEXT,
  detail TEXT,
  created_at BIGINT NOT NULL,
  UNIQUE (external_id, event_key)
);
