// A goal row the provider took back stays in the log when the score fell while we were not listening (NA Hussein Dey U20 - JS El Biar
// U20 20.12: goals logged 0-1 at 67' and 1-1 at 91', final result 0-1). The FINAL score is the truth for the result, so a finished match
// never keeps more goal rows for a side than that side scored: the LATEST rows above the final score are removed. Missing goals are
// never invented. Own goals / unclear team labels: nothing is touched unless the surplus is clear on a side.
import pool from './db.js';

// Pure: ids of the goal rows above the final score. events: [{ id, team }] in logging order.
export function surplusGoalIds(events, homeName, awayName, home, away) {
  const side = (e) => (e.team === homeName ? 'home' : e.team === awayName ? 'away' : null);
  const rows = { home: [], away: [] };
  for (const e of events || []) { const s = side(e); if (s) rows[s].push(e.id); }
  const out = [];
  if (Number.isFinite(home) && rows.home.length > home) out.push(...rows.home.slice(home));
  if (Number.isFinite(away) && rows.away.length > away) out.push(...rows.away.slice(away));
  return out;
}

export async function reconcileFinishedGoals({ db = pool, log = console.log } = {}) {
  const { rows } = await db.query(
    `SELECT mc.id, mc.home_team, mc.away_team, mc.result_home, mc.result_away FROM matches_cache mc
      WHERE mc.status = 'FINISHED' AND mc.result_home IS NOT NULL AND mc.result_away IS NOT NULL
        AND start_time_tz(mc.start_time) > NOW() - INTERVAL '2 days'
        AND (SELECT COUNT(*) FROM match_events e WHERE e.match_id = mc.id AND e.type = 'GOAL') > mc.result_home + mc.result_away
      LIMIT 20`);
  let removed = 0;
  for (const m of rows || []) {
    const { rows: ev } = await db.query("SELECT id, team FROM match_events WHERE match_id = $1 AND type = 'GOAL' ORDER BY id", [m.id]);
    const ids = surplusGoalIds(ev, m.home_team, m.away_team, Number(m.result_home), Number(m.result_away));
    if (!ids.length) continue;
    await db.query('DELETE FROM match_events WHERE id = ANY($1::int[])', [ids]);
    removed += ids.length;
    log('[goal-reconcile] ' + m.id + ' ' + m.home_team + ' - ' + m.away_team + ' final ' + m.result_home + '-' + m.result_away + ': removed ' + ids.length + ' goal row(s) above the final score');
  }
  return removed;
}
