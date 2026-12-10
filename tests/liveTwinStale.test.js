import { describe, it, expect } from 'vitest';
import { pickLiveTwin, liveDataIsStale } from '../server/liveTwin.js';

const NOW = Date.parse('2026-12-10T19:14:00Z');
const base = { start_time: '2026-12-10T17:45:00.000Z', live_home_score: 0, live_away_score: 4, live_minute: '60:59', status: 'LIVE' };
// The case from production: the catalogue record kept a frozen clock, the in-play record under another name is fresh.
const catalogue = { ...base, id: 'l365-5345438', home_team: 'Hapoel Be`er Sheva FC', away_team: 'Juventus Turin', live_minute_updated_at: NOW - 15 * 60 * 1000 };
const inPlay = { ...base, id: 'l365-5384538', home_team: 'Hapoel Beer Sheva', away_team: 'Juventus', live_minute_updated_at: NOW - 5 * 1000 };

describe('a record with a frozen live clock', () => {
  it('is stale only while LIVE with an old minute stamp and no final result', () => {
    expect(liveDataIsStale(catalogue, NOW)).toBe(true);
    expect(liveDataIsStale(inPlay, NOW)).toBe(false);
    expect(liveDataIsStale({ ...catalogue, status: 'FINISHED' }, NOW)).toBe(false);
    expect(liveDataIsStale({ ...catalogue, result_home: 0, result_away: 4 }, NOW)).toBe(false);
    expect(liveDataIsStale({ ...catalogue, live_minute_updated_at: null }, NOW)).toBe(false);
  });
  it('gives way to the fresher in-play twin', () => {
    expect(pickLiveTwin(catalogue, [inPlay], NOW)?.id).toBe('l365-5384538');
  });
  it('keeps its own data when the other record is not fresher', () => {
    const older = { ...inPlay, live_minute_updated_at: NOW - 30 * 60 * 1000 };
    expect(pickLiveTwin(catalogue, [older], NOW)).toBeNull();
  });
  it('a record with a fresh clock still receives its own live data', () => {
    expect(pickLiveTwin(inPlay, [catalogue], NOW)).toBeNull();
  });
});

import { dedupeMatches } from '../server/fixtureDedupe.js';
describe('the match list with a frozen duplicate', () => {
  const mk = (id, home, away, upd, h, a, minute) => ({ id, homeTeam: home, awayTeam: away, startTime: '2026-12-10T17:45:00.000Z', league: 'l365_international__uefa_europa_league', status: 'LIVE',
    markets: [{ options: [{ odds: 2 }] }], currentMinute: minute, currentMinuteUpdatedAt: upd, liveHomeScore: h, liveAwayScore: a, liveStatus: '2H' });
  it('shows the score and minute of the record that is still updated', () => {
    const frozen = mk('l365-1', 'Getafe CF', 'Inter Club de Escaldes', NOW - 15 * 60 * 1000, 2, 1, '61');
    const fresh = mk('l365-2', 'Getafe', 'Inter Escaldes', NOW - 4000, 4, 1, '75');
    const [m] = dedupeMatches([frozen, fresh]);
    expect([m.liveHomeScore, m.liveAwayScore, m.currentMinute]).toEqual([4, 1, '75']);
  });
  it('two records that both update keep the first choice', () => {
    const a = mk('l365-1', 'Getafe CF', 'Inter Club de Escaldes', NOW - 4000, 4, 1, '75');
    const b = mk('l365-2', 'Getafe', 'Inter Escaldes', NOW - 9000, 4, 1, '75');
    const [m] = dedupeMatches([a, b]);
    expect([m.liveHomeScore, m.liveAwayScore]).toEqual([4, 1]);
  });
});
