import { describe, it, expect } from 'vitest';
import { pickFinishedTwin } from '../server/london365/abandonedLive.js';

const row = { id: 'l365-1', home_team: 'KVC Westerlo', away_team: 'KAA Gent', start_time: '2026-12-20T18:15:00.000Z' };
const fin = (id, h, a, r, s, t = '2026-12-20T18:15:00.000Z') => ({ id, home_team: h, away_team: a, status: 'FINISHED', result_home: r, result_away: s, start_time: t });
describe('finished twin of an abandoned LIVE record', () => {
  it('takes the one finished twin with both clubs, sides aligned', () => {
    expect(pickFinishedTwin(row, [fin('l365-2', 'Westerlo', 'Gent', 3, 2)])).toEqual({ twinId: 'l365-2', home: 3, away: 2 });
    expect(pickFinishedTwin(row, [fin('l365-3', 'Gent', 'Westerlo', 2, 3)])).toEqual({ twinId: 'l365-3', home: 3, away: 2 });
  });
  it('ignores other matches at the same hour (one club only), unfinished twins, other hours', () => {
    expect(pickFinishedTwin(row, [fin('x', 'Lierse SK', 'Genk II', 1, 2)])).toBe(null);
    expect(pickFinishedTwin(row, [{ ...fin('y', 'Westerlo', 'Gent', 3, 2), status: 'LIVE' }])).toBe(null);
    expect(pickFinishedTwin(row, [fin('z', 'Westerlo', 'Gent', 3, 2, '2026-12-20T14:00:00.000Z')])).toBe(null);
  });
  it('two twins that disagree are not guessed', () => {
    expect(pickFinishedTwin(row, [fin('a', 'Westerlo', 'Gent', 3, 2), fin('b', 'Westerlo', 'Gent', 1, 0)])).toBe(null);
  });
});
