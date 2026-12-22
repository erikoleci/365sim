import { describe, it, expect } from 'vitest';
import { cpuLevel } from '../server/cpuWatch.js';

describe('cpu watch', () => {
  it('computes the CPU share of a sample', () => {
    expect(cpuLevel(7_500_000, 15000)).toBeCloseTo(50);
    expect(cpuLevel(15_000_000, 15000)).toBeCloseTo(100);
    expect(cpuLevel(1000, 0)).toBe(0);
  });
});
