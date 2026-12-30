import { looseSameClub, leagueCountry, hasQualifier } from './fixtureLink.js';

// A match with open tickets that never started here may have been PLAYED under another id of the provider with another kick-off: the
// pre-match list said 29.12 16:00 for El Qanah FC - Suez Petrojet, the match was played on 28.12 as Al Qanah - Petrojet. The normal link needs the
// same minute, so it cannot see this. Same country, both clubs, same home/away order, within two days, exactly one candidate.
// Only information for the owner (a wrong date is not proof enough to pay or lose a ticket on its own): nothing is settled with it.
export const PLAYED_WINDOW_MS = 48 * 3600 * 1000;
export function playedElsewhere(row, finished) {
  const mine = { home_team: row.match_home, away_team: row.match_away }; const at = Date.parse(row.start_time); const country = leagueCountry(row.league);
  if (!Number.isFinite(at) || !country) return null;
  const hits = finished.filter((f) => f.id !== row.match_id && f.result_home != null && f.result_away != null && Math.abs(Date.parse(f.start_time) - at) <= PLAYED_WINDOW_MS
    && leagueCountry(f.league) === country && hasQualifier(f) === hasQualifier(mine) && looseSameClub(mine.home_team, f.home_team) && looseSameClub(mine.away_team, f.away_team));
  if (hits.length !== 1) return null;
  const f = hits[0];
  return { matchId: f.id, home: f.home_team, away: f.away_team, homeScore: Number(f.result_home), awayScore: Number(f.result_away), start: Date.parse(f.start_time) };
}
