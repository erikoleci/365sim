import { describe, it, expect } from 'vitest';
import { marketCategory } from '../server/oddsUtils.js';

describe('marketCategory', () => {
  it('puts every corner market in the Korne tab, whatever the provider called the category', () => {
    expect(marketCategory('Total corners (10.5)', 'Kryesore')).toBe('Korne');
    expect(marketCategory('Corner 1x2', 'Kryesore')).toBe('Korne');
    expect(marketCategory('1st half - corner handicap (-0.5)', 'Kryesore')).toBe('Korne');
    expect(marketCategory('Lart/Poshte Korne Totali', 'Kornet')).toBe('Korne');
    expect(marketCategory('Gara e Korneve', 'Korne')).toBe('Korne');
  });
  it('leaves other markets and categories alone', () => {
    expect(marketCategory('1X2', 'Kryesore')).toBe('Kryesore');
    expect(marketCategory('Total bookings', 'Kartona')).toBe('Kartona');
    expect(marketCategory('Corner cards', 'Kartona')).toBe('Kartona');
    expect(marketCategory('Foo', undefined)).toBeUndefined();
  });
});
