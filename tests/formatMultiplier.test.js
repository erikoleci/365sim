import { describe, it, expect } from 'vitest';
import { formatMultiplier } from '../utils/formatMultiplier';

describe('formatMultiplier', () => {
  it('shows at most 2 decimals under 10, 1 under 100, none from 100', () => {
    expect(formatMultiplier(0.7089)).toBe('x0.71');
    expect(formatMultiplier(1.0633)).toBe('x1.06');
    expect(formatMultiplier(8.8607)).toBe('x8.86');
    expect(formatMultiplier(26.582)).toBe('x26.6');
    expect(formatMultiplier(250.4)).toBe('x250');
  });
  it('drops trailing zeros and survives strings / junk', () => {
    expect(formatMultiplier(5)).toBe('x5');
    expect(formatMultiplier('2.50')).toBe('x2.5');
    expect(formatMultiplier(NaN)).toBe('NaN');
  });
});
