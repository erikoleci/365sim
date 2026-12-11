import { describe, it, expect } from 'vitest';
import { classifyName } from '../scripts/market-audit.mjs';

describe('market audit classification', () => {
  it('a half goal line is recognised and can be offered in play', () => {
    expect(classifyName('Sa Gola Shënohen në Pjesën e 1re', ['Lart 1.5', 'Poshte 1.5'])).toBe('OK');
  });
  it('a nonsense name has no rule', () => {
    expect(classifyName('Zzz Foo Bar 123', ['A'])).toBe('PA RREGULL');
  });
});
