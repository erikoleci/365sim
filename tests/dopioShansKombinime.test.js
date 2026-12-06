import { describe, it, expect } from 'vitest';
import { extraMarketOutcome } from '../server/extraMarkets.js';

const leg = (sel) => ({ selection_name: sel, selection_id: sel });
const final = (h, a) => ({ homeScore: h, awayScore: a });
const m = 'dopio shans me kombinime';

describe('"Dopio Shans me Kombinime" writes away-or-draw as 2X as well as X2', () => {
  it('FC Zurich - FC Lugano 1-1: 2X_2+ wins (draw, 2 goals)', () => {
    expect(extraMarketOutcome(leg('2X_2+'), m, final(1, 1))).toBe('WON');
  });
  it('2X_2+ loses on a home win or too few goals', () => {
    expect(extraMarketOutcome(leg('2X_2+'), m, final(2, 1))).toBe('LOST');
    expect(extraMarketOutcome(leg('2X_2+'), m, final(0, 0))).toBe('LOST');
  });
  it('X2_ and 1X_ still work', () => {
    expect(extraMarketOutcome(leg('X2_2+'), m, final(1, 1))).toBe('WON');
    expect(extraMarketOutcome(leg('1X_0-1'), m, final(1, 0))).toBe('WON');
  });
});
