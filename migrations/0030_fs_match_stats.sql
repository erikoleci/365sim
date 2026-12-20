-- Final corner / card totals of a finished match as Flashscore prints them: a third opinion next to our counter and event log
-- (settlement takes the value two sources agree on, see server/statVote.js). Written by server/flashscore.js, read-only for settlement.
CREATE TABLE IF NOT EXISTS fs_match_stats (
  match_id      TEXT PRIMARY KEY,
  corners_home  INTEGER,
  corners_away  INTEGER,
  yellow_home   INTEGER,
  yellow_away   INTEGER,
  red_home      INTEGER,
  red_away      INTEGER,
  updated_at    BIGINT NOT NULL
);
