// "Rregullo vet": compares every settled leg of ONE ticket with what the rules give at the FINAL score of its (finished) match, and lists the
// legs that disagree. Born from Bournemouth - Hull 5.12: "Gol/JoGol Po" was closed WON in play on a wrong live score and stayed WON after the
// final 0-2. Only WON / LOST legs of FINISHED matches with a stored result are judged; a leg the rules cannot decide (stats, players, combos)
// and a match that went to extra time (the stored result is not the 90' score) are left alone.
import { determineLegOutcome } from './matchSettlement.js';
import { ctxFor } from './resultCorrection.js';

const safe = (leg, ctx) => { try { return determineLegOutcome(leg, ctx) || null; } catch { return null; } };

// extrasByMatch (optional): matchId -> { stats, htStats } = the final / half-time corner and card counters, so corner and card legs are judged too.
// Without it (or without an entry for a match) those legs are left alone, as before.
export function auditLegs(legs, matchesById, extrasByMatch = new Map()) {
  const out = [];
  for (const leg of legs || []) {
    if (leg.status !== 'WON' && leg.status !== 'LOST') continue;
    const m = matchesById.get(leg.match_id);
    if (!m || m.status !== 'FINISHED' || m.result_home == null || m.result_away == null) continue;
    if (m.rt_home != null || m.rt_away != null) continue; // extra time: the score the rules need is the one at 90'
    const home = Number(m.result_home); const away = Number(m.result_away);
    if (!Number.isFinite(home) || !Number.isFinite(away)) continue;
    const ex = extrasByMatch.get(leg.match_id) || {};
    const shouldBe = safe(leg, { ...ctxFor(home, away, m), stats: ex.stats, htStats: ex.htStats });
    if ((shouldBe === 'WON' || shouldBe === 'LOST') && shouldBe !== leg.status) {
      out.push({ legId: leg.id, betId: leg.bet_id, match: `${m.home_team} - ${m.away_team}`, final: `${home}-${away}`,
        market: leg.market_name, selection: leg.selection_name || leg.selection_id, current: leg.status, shouldBe });
    }
  }
  return out;
}
