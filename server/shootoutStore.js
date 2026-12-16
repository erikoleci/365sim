import pool from './db.js';
import { shootoutSnapshot, restoreShootout } from './shootout.js';
import { shootoutLegOutcome, isShootoutMarket } from './shootout.js';

// Saves the state of a match's shootout (after each kick). A missing table must never break the live feed.
export async function saveShootout(matchId) {
  const s = shootoutSnapshot(matchId);
  if (!s) return;
  try {
    await pool.query(
      `INSERT INTO match_shootouts (match_id, home_scored, away_scored, home_taken, away_taken, ended, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (match_id) DO UPDATE SET home_scored = $2, away_scored = $3, home_taken = $4, away_taken = $5, ended = $6, updated_at = $7`,
      [matchId, s.homeScored, s.awayScored, s.homeTaken, s.awayTaken, s.ended, Date.now()]);
  } catch { /* not migrated yet */ }
}

export async function loadShootout(matchId) {
  const live = shootoutSnapshot(matchId);
  if (live && live.ended) return live;
  try {
    const { rows } = await pool.query('SELECT * FROM match_shootouts WHERE match_id = $1', [matchId]);
    const r = rows[0];
    if (!r) return live;
    const snap = { homeScored: r.home_scored, awayScored: r.away_scored, homeTaken: r.home_taken, awayTaken: r.away_taken, ended: r.ended };
    restoreShootout(matchId, snap);
    return snap;
  } catch { return live; }
}

// Settles the PENDING shootout legs of a match once its shootout is over (the 90-minute legs were settled at the final whistle).
// What the rules cannot decide stays PENDING for the owner. Returns the number of settled legs.
export async function settleShootoutLegs(matchId, recomputeBetStatus) {
  const snap = await loadShootout(matchId);
  if (!snap || !snap.ended) return 0;
  const { rows: legs } = await pool.query(`SELECT * FROM bet_selections WHERE match_id = $1 AND status = 'PENDING'`, [matchId]);
  let done = 0;
  const bets = new Set();
  for (const leg of legs) {
    if (!isShootoutMarket(leg.market_name)) continue;
    const outcome = shootoutLegOutcome(leg.market_name, leg.selection_name || leg.selection_id, snap);
    if (!outcome) continue;
    const { rowCount } = await pool.query(`UPDATE bet_selections SET status = $1 WHERE id = $2 AND status = 'PENDING'`, [outcome, leg.id]);
    if (rowCount) { done++; bets.add(leg.bet_id); }
  }
  for (const betId of bets) await recomputeBetStatus(betId);
  if (done) console.log('[shootout] settled ' + done + ' shootout legs of ' + matchId);
  return done;
}
