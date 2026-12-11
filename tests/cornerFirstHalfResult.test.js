import { describe, it, expect } from 'vitest';
import { extraMarketOutcome, matchExtraMarket } from '../server/extraMarkets.js';
import { describeMarket } from '../server/marketRules.js';

const NAME = 'rezultati i pjeses se pare korne';
const leg = (sel) => ({ selection_name: sel });
const ctx = (h, a) => ({ htStats: { cornersHome: h, cornersAway: a }, stats: { cornersHome: 9, cornersAway: 1 } });

describe('Rezultati i pjeses se pare Korne (1 / X / 2)', () => {
  it('is a known, auto-settled market', () => {
    expect(matchExtraMarket(NAME)).toBe(true);
    expect(describeMarket('x', 'Rezultati i pjeses se pare Korne').autoSettles).toBe(true);
  });
  it('is decided on the half-time corner counters, not the final ones', () => {
    expect(extraMarketOutcome(leg('1'), NAME, ctx(4, 2))).toBe('WON');
    expect(extraMarketOutcome(leg('2'), NAME, ctx(4, 2))).toBe('LOST');
    expect(extraMarketOutcome(leg('X'), NAME, ctx(3, 3))).toBe('WON');
    expect(extraMarketOutcome(leg('X'), NAME, ctx(4, 2))).toBe('LOST');
  });
  it('stays pending without the half-time snapshot', () => {
    expect(extraMarketOutcome(leg('1'), NAME, { stats: { cornersHome: 5, cornersAway: 1 } })).toBeNull();
    expect(extraMarketOutcome(leg('1'), NAME, { htStats: { cornersHome: null, cornersAway: 2 } })).toBeNull();
  });
});
