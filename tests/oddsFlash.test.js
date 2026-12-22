import { describe, it, expect } from 'vitest';
import { oddsFlashFor } from '../utils/oddsFlash.ts';

const board = (odds) => [{ id: 'm', options: odds.map((o, i) => ({ id: String(i), odds: o })) }];
describe('odds arrows', () => {
  it('no arrows when the whole board shifts by an odds trim (-0.03 / -0.06, and back)', () => {
    const prev = new Map();
    oddsFlashFor(prev, board([2.1, 3.4, 1.9, 5]));
    expect(oddsFlashFor(prev, board([2.07, 3.37, 1.87, 4.97])).size).toBe(0);
    expect(oddsFlashFor(prev, board([2.01, 3.31, 1.81, 4.91])).size).toBe(0);
    expect(oddsFlashFor(prev, board([2.1, 3.4, 1.9, 5])).size).toBe(0);
  });
  it('a real market move still flashes', () => {
    const prev = new Map();
    oddsFlashFor(prev, board([2.1, 3.4, 1.9]));
    const f = oddsFlashFor(prev, board([1.8, 3.4, 1.9]));
    expect(f.get('m-0')).toBe('down');
    expect(f.size).toBe(1);
  });
});
