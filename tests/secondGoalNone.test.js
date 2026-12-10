import { describe, it, expect } from 'vitest';
import { determineLegOutcome } from '../server/matchSettlement.js';

const leg = (sel) => ({ market_id: 'x', market_name: 'Shenon golin e dyte (skuadra)', selection_id: sel, selection_name: sel, match_home: 'Stuttgart', match_away: 'Lille' });
const res = (h, a) => ({ homeScore: h, awayScore: a, totalGoals: h + a, bothScored: h > 0 && a > 0, winner: h > a ? 'HOME' : a > h ? 'AWAY' : 'DRAW' });

describe('"scores the 2nd goal": a finished match with fewer than two goals', () => {
  it('0-0, 0-1 and 1-0 at full time: side selection 1 and 2 are LOST', () => {
    for (const [h, a] of [[0, 0], [0, 1], [1, 0]]) {
      expect(determineLegOutcome(leg('1'), { ...res(h, a), finalResult: true })).toBe('LOST');
      expect(determineLegOutcome(leg('2'), { ...res(h, a), finalResult: true })).toBe('LOST');
    }
  });
  it('not decided without the final result (in play / half-time score)', () => {
    expect(determineLegOutcome(leg('1'), res(0, 1))).toBeNull();
    expect(determineLegOutcome(leg('2'), res(0, 0))).toBeNull();
  });
  it('with two or more goals the goal order still decides', () => {
    const goalOrder = { first: 'AWAY', second: 'HOME', last: 'HOME', sides: ['AWAY', 'HOME'] };
    expect(determineLegOutcome(leg('1'), { ...res(1, 1), goalOrder, finalResult: true })).toBe('WON');
    expect(determineLegOutcome(leg('2'), { ...res(1, 1), goalOrder, finalResult: true })).toBe('LOST');
  });
  it('the unoffered X option is still not decided', () => {
    expect(determineLegOutcome(leg('X'), { ...res(0, 1), finalResult: true })).toBeNull();
  });
});
