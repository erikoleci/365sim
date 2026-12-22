// What Flashscore's phase of a match means for CLOSING it. Pure; no clock limits (no 90', no 120', no "N minutes since kick-off") decide anything here.
//   close     Flashscore says the match is finished (seen in two cycles in a row), it is the same fixture (kick-off within 15 min) and its score is
//             OURS. After penalties Flashscore's list score may carry the shootout, so a level score of ours is accepted when penalties were seen.
//   hold      Flashscore says it is still being played (1st half, half time, 2nd half, extra time, penalties): a clock that froze, a feed that
//             dropped the match or a late kick-off must NOT close it. Bounded: after maxHoldMs since kick-off the old backstops take over.
//   keep      extra time / penalties: the 90 minutes are settled, the match stays LIVE.
//   close (fromFlashscore)  our feed has no score, or stopped behind theirs (fewer goals on both sides' totals): their final score is used.
//   mismatch  Flashscore says finished but the score is not ours (and ours is not simply behind): nothing is closed on it (logged); the feed-based rules go on.
//   none      no (fresh, verified) Flashscore information.
export const FS_MAX_HOLD_MS = 5 * 3600 * 1000; // same bound as abandonedLive.js MAX_LIVE_HOURS
const PLAYING = new Set(['1H', 'HT', '2H', 'ET', 'PEN']);

export function fsDecision(row, fs, now = Date.now()) {
  if (!row || !fs) return { action: 'none' };
  const kickoff = Date.parse(row.start_time);
  if (fs.phase === 'FT') {
    const fixtureOk = Number.isFinite(kickoff) && Number.isFinite(fs.start) && Math.abs(fs.start - kickoff) <= 15 * 60000;
    if (!fixtureOk) return { action: 'none' };
    // Stage 11 = After Penalties, 10 = After Extra Time: the final stage itself says what was played, even when no cycle saw ET / PEN live.
    const pens = Boolean(fs.sawPen) || Number(fs.stageId) === 11;
    const et = Boolean(fs.sawEt) || pens || Number(fs.stageId) === 10;
    const hasScore = row.live_home_score != null && row.live_away_score != null && Number.isInteger(Number(row.live_home_score)) && Number.isInteger(Number(row.live_away_score));
    const fh = Number(fs.home); const fa = Number(fs.away);
    const fsScore = Number.isInteger(fh) && Number.isInteger(fa) && fh >= 0 && fa >= 0;
    if (hasScore) {
      const h = Number(row.live_home_score); const a = Number(row.live_away_score);
      const same = fsScore && fh === h && fa === a;
      const afterPens = pens && h === a;
      if (same || afterPens) return { action: 'close', home: h, away: a };
      // Our feed went quiet and stopped BEHIND Flashscore (both sides at most theirs, fewer goals in all): their score is the later one of the same match.
      // Never after penalties (their list score may carry the shootout) and, when extra time was played, only with the 90-minute score captured
      // (rt_home / rt_away), because settlement takes the extra-time goals off the final score with it.
      const behind = fsScore && !pens && h <= fh && a <= fa && h + a < fh + fa && (!et || (row.rt_home != null && row.rt_away != null));
      if (behind) return { action: 'close', home: fh, away: fa, fromFlashscore: true };
      return { action: 'mismatch', ours: h + '-' + a, theirs: fs.home + '-' + fs.away };
    }
    // No score of ours at all (the feed never delivered one): Flashscore's final score, same restrictions.
    if (fsScore && !pens && (!et || (row.rt_home != null && row.rt_away != null))) return { action: 'close', home: fh, away: fa, fromFlashscore: true };
    return { action: 'none' };
  }
  if (!PLAYING.has(fs.phase)) return { action: 'none' };
  if (Number.isFinite(kickoff) && now - kickoff >= FS_MAX_HOLD_MS) return { action: 'none' };
  if (fs.phase === 'ET' || fs.phase === 'PEN') return { action: 'keep', phase: fs.phase };
  return { action: 'hold', phase: fs.phase };
}
