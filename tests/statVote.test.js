import { describe, it, expect } from 'vitest';
import { voteCounters } from '../server/statVote.js';
import { finalStats } from '../server/flashscoreMap.js';

const c = (src, ...vals) => ({ src, vals });
describe('voteCounters', () => {
  it('Madryn - Colon: counter and Flashscore say 1-8, the log says 1-9 -> 1-8', () => {
    const r = voteCounters([c('counter', [1, 8]), c('log', [1, 9]), c('fs', [1, 8])]);
    expect(r.status).toBe('agreed'); expect(r.value).toEqual([1, 8]);
  });
  it('restart case: stale counter, log and Flashscore agree -> log value', () => {
    const r = voteCounters([c('counter', [10, 5]), c('log', [11, 6]), c('fs', [11, 6])]);
    expect(r.status).toBe('agreed'); expect(r.value).toEqual([11, 6]);
  });
  it('two sources that differ and nobody else -> disputed (the ticket stays open)', () => {
    expect(voteCounters([c('counter', [1, 5]), c('log', [8, 9])]).status).toBe('disputed');
  });
  it('three different values -> disputed', () => {
    expect(voteCounters([c('counter', [1, 5]), c('log', [8, 9]), c('fs', [7, 9])]).status).toBe('disputed');
  });
  it('two against two is a tie -> disputed', () => {
    expect(voteCounters([c('a', [3, 2]), c('b', [3, 2]), c('c', [4, 2]), c('d', [4, 2])]).status).toBe('disputed');
  });
  it('everyone equal -> agreed; one source alone -> single; none -> none', () => {
    expect(voteCounters([c('a', [3, 2]), c('b', [3, 2])]).status).toBe('agreed');
    expect(voteCounters([c('a', [3, 2])]).status).toBe('single');
    expect(voteCounters([]).status).toBe('none');
    expect(voteCounters([c('a', [NaN, 2])]).status).toBe('none');
  });
  it('a candidate with alternatives backs the one group it matches (Flashscore cards with a second yellow)', () => {
    const r = voteCounters([c('counter', [3, 4]), c('log', [3, 4]), c('other', [3, 6]), c('fs', [3, 5], [3, 4])]);
    expect(r.status).toBe('agreed'); expect(r.value).toEqual([3, 4]);
  });
  it('a candidate with alternatives that matches two groups abstains and cannot break the tie', () => {
    expect(voteCounters([c('counter', [3, 4]), c('log', [3, 5]), c('fs', [3, 5], [3, 4])]).status).toBe('disputed');
  });
});
describe('finalStats', () => {
  const stats = { periods: [{ period: 'Match', groups: [{ statistics: [
    { name: 'Corner kicks', home: '1', away: '8', home_value: 1, away_value: 8 },
    { name: 'Yellow cards', home: '3', away: '4', home_value: 3, away_value: 4 },
    { name: 'Red cards', home: '0', away: '1', home_value: 0, away_value: 1 },
  ] }] }] };
  it('reads corners and cards of the whole match', () => {
    expect(finalStats(stats)).toEqual({ cornersHome: 1, cornersAway: 8, yellowHome: 3, yellowAway: 4, redHome: 0, redAway: 1 });
  });
  it('null when the rows are missing', () => { expect(finalStats({ periods: [] })).toBeNull(); expect(finalStats(null)).toBeNull(); });
});
