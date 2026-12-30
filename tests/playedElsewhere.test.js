import { describe, it, expect } from 'vitest';
import { playedElsewhere } from '../server/playedElsewhere.js';
// The real records of 28.12.2026 (node server/findMatch.js qanah)
const row = { match_id: 'l365-5415509', match_home: 'El Qanah FC', match_away: 'Suez Petrojet', league: 'l365_egypt__premier_league', start_time: '2026-12-29T15:00:00.000Z' };
const real = { id: 'l365-5420920', home_team: 'Al Qanah', away_team: 'Petrojet', league: 'l365_egypt__egypt_division_1', start_time: '2026-12-28T17:55:25.000Z', result_home: 0, result_away: 0 };
describe('a match that was played under another id and date', () => {
  it('finds Al Qanah - Petrojet 0-0', () => expect(playedElsewhere(row, [real])).toEqual({ matchId: 'l365-5420920', home: 'Al Qanah', away: 'Petrojet', homeScore: 0, awayScore: 0, start: Date.parse(real.start_time) }));
  it('says nothing when it is not certain', () => {
    const no = (x) => expect(playedElsewhere(row, [{ ...real, ...x }])).toBeNull();
    no({ home_team: 'Petrojet', away_team: 'Al Qanah' }); // the return match
    no({ start_time: '2026-12-25T17:55:00.000Z' }); no({ league: 'l365_jordan__premier_league' }); no({ away_team: 'Petrojet U21' }); no({ away_team: 'Zamalek' }); no({ result_home: null }); no({ id: row.match_id });
    expect(playedElsewhere(row, [real, { ...real, id: 'l365-1' }])).toBeNull(); // two candidates
    expect(playedElsewhere({ ...row, league: 'x' }, [real])).toBeNull();
  });
});
