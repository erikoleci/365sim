// Backstop for a match that stays LIVE long after it was played (19-20.12.2026: Charleroi - Genk, Rangers - Hearts, Westerlo - Gent
// stayed LIVE for two days while their in-play twin was FINISHED with the score). The normal end detection defers while a twin is
// "unclear" and a record the provider keeps listing never counts as missing. No match lasts MAX_LIVE_HOURS, so after that age the
// record is closed for good: from the ONE finished twin that has BOTH clubs in common (both clubs matched loosely ("KVC Westerlo" = "Westerlo"), sides aligned) when there is
// one, otherwise closed without a result (never an invented score; any ticket stays pending for the owner).
import { looseSameClub } from '../fixtureLink.js';

export const MAX_LIVE_HOURS = Math.max(4, Number(process.env.ABANDONED_LIVE_HOURS) || 5);
const TWIN_START_TOLERANCE_MS = 20 * 60 * 1000;

// Pure: the finished twin of `row` among `candidates` (matches_cache rows) -> { twinId, home, away } or null.
export function pickFinishedTwin(row, candidates) {
  const t = Date.parse(row && row.start_time);
  if (!Number.isFinite(t)) return null;
  const hits = [];
  for (const c of candidates || []) {
    if (!c || c.id === row.id || c.status !== 'FINISHED' || c.result_home == null || c.result_away == null) continue;
    if (Math.abs(Date.parse(c.start_time) - t) > TWIN_START_TOLERANCE_MS) continue;
    const straight = looseSameClub(row.home_team, c.home_team) && looseSameClub(row.away_team, c.away_team);
    const crossed = looseSameClub(row.home_team, c.away_team) && looseSameClub(row.away_team, c.home_team);
    if (straight === crossed) continue; // neither (different match) or both (cannot align the sides)
    hits.push({ twinId: c.id, home: Number(crossed ? c.result_away : c.result_home), away: Number(crossed ? c.result_home : c.result_away) });
  }
  if (hits.length !== 1) return null;
  const same = hits.every((h) => h.home === hits[0].home && h.away === hits[0].away);
  return same ? hits[0] : null;
}
