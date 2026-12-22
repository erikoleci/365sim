// What Flashscore's phase of a match means for CLOSING it. Pure; no clock limits (no 90', no 120', no "N minutes since kick-off") decide anything here.
//   close     Flashscore says the match is finished (seen in two cycles in a row), it is the same fixture (kick-off within 15 min) and its score is
//             OURS. After penalties Flashscore's list score may carry the shootout, so a level score of ours is accepted when penalties were seen.
//   hold      Flashscore says it is still being played (1st half, half time, 2nd half, extra time, penalties): a clock that froze, a feed that
//             dropped the match or a late kick-off must NOT close it. Bounded: after maxHoldMs since kick-off the old backstops take over.
//   keep      extra time / penalties: the 90 minutes are settled, the match stays LIVE.
//   mismatch  Flashscore says finished but the score is not ours: nothing is closed on it (logged); the feed-based rules go on.
//   none      no (fresh, verified) Flashscore information.
export const FS_MAX_HOLD_MS = 5 * 3600 * 1000; // same bound as abandonedLive.js MAX_LIVE_HOURS
const PLAYING = new Set(['1H', 'HT', '2H', 'ET', 'PEN']);

export function fsDecision(row, fs, now = Date.now()) {
  if (!row || !fs) return { action: 'none' };
  const kickoff = Date.parse(row.start_time);
  if (fs.phase === 'FT') {
    const fixtureOk = Number.isFinite(kickoff) && Number.isFinite(fs.start) && Math.abs(fs.start - kickoff) <= 15 * 60000;
    const hasScore = row.live_home_score != null && row.live_away_score != null && Number.isInteger(Number(row.live_home_score)) && Number.isInteger(Number(row.live_away_score));
    if (!fixtureOk || !hasScore) return { action: 'none' };
    const h = Number(row.live_home_score); const a = Number(row.live_away_score);
    const same = Number(fs.home) === h && Number(fs.away) === a;
    const afterPens = fs.sawPen && h === a;
    if (same || afterPens) return { action: 'close', home: h, away: a };
    return { action: 'mismatch', ours: h + '-' + a, theirs: fs.home + '-' + fs.away };
  }
  if (!PLAYING.has(fs.phase)) return { action: 'none' };
  if (Number.isFinite(kickoff) && now - kickoff >= FS_MAX_HOLD_MS) return { action: 'none' };
  if (fs.phase === 'ET' || fs.phase === 'PEN') return { action: 'keep', phase: fs.phase };
  return { action: 'hold', phase: fs.phase };
}
