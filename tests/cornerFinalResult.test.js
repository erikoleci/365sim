import { describe, it, expect } from 'vitest';
import { extraMarketOutcome, matchExtraMarket } from '../server/extraMarkets.js';

const NAME = 'rezultat final me korne';
const leg = (sel) => ({ selection_name: sel });
const ctx = (h, a) => ({ stats: { cornersHome: h, cornersAway: a }, htStats: { cornersHome: 0, cornersAway: 9 } });

describe('Rezultat final me Korne (1 / X / 2)', () => {
  it('is a known market', () => expect(matchExtraMarket(NAME)).toBe(true));
  it('2 wins when the away side had more corners in the whole match', () => {
    expect(extraMarketOutcome(leg('2'), NAME, ctx(4, 6))).toBe('WON');
    expect(extraMarketOutcome(leg('1'), NAME, ctx(4, 6))).toBe('LOST');
    expect(extraMarketOutcome(leg('2'), NAME, ctx(6, 4))).toBe('LOST');
  });
  it('X wins on equal corners', () => {
    expect(extraMarketOutcome(leg('X'), NAME, ctx(5, 5))).toBe('WON');
    expect(extraMarketOutcome(leg('2'), NAME, ctx(5, 5))).toBe('LOST');
  });
  it('stays pending without counters or with an unknown option', () => {
    expect(extraMarketOutcome(leg('2'), NAME, {})).toBeNull();
    expect(extraMarketOutcome(leg('Po'), NAME, ctx(4, 6))).toBeNull();
  });
});
