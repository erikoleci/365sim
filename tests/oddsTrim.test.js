import { describe, it, expect } from 'vitest';
import { trimOdds, trimMatch, trimBody, trimChanges } from '../server/oddsTrim.js';

describe('odds trim', () => {
  it('lowers a price by the level and never below 1.01', () => {
    expect(trimOdds(2.5, 0.03)).toBe(2.47);
    expect(trimOdds(2.5, 0.06)).toBe(2.44);
    expect(trimOdds(1.03, 0.06)).toBe(1.01);
  });
  it('leaves suspended placeholders, bad values and level 0 alone', () => {
    expect(trimOdds(1.01, 0.06)).toBe(1.01);
    expect(trimOdds(1, 0.06)).toBe(1);
    expect(trimOdds(null, 0.06)).toBe(null);
    expect(trimOdds(2.5, 0)).toBe(2.5);
  });
  it('trims every option of every market without touching the input', () => {
    const m = { id: 'a', markets: [{ id: 'x', options: [{ id: '1', odds: 2 }, { id: '2', odds: 3.4 }] }] };
    const t = trimMatch(m, 0.03);
    expect(t.markets[0].options.map((o) => o.odds)).toEqual([1.97, 3.37]);
    expect(m.markets[0].options.map((o) => o.odds)).toEqual([2, 3.4]);
    expect(trimMatch(m, 0)).toBe(m);
  });
  it('trims list, single match and change frames', () => {
    const m = { markets: [{ options: [{ odds: 2 }] }] };
    expect(trimBody({ matches: [m, m] }, 0.06).matches[1].markets[0].options[0].odds).toBe(1.94);
    expect(trimBody({ match: m }, 0.06).match.markets[0].options[0].odds).toBe(1.94);
    expect(trimChanges([{ oldOdds: null, newOdds: 2 }], 0.03)).toEqual([{ oldOdds: null, newOdds: 1.97 }]);
  });
});
