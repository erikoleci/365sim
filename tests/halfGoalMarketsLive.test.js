import { describe, it, expect } from 'vitest';
import { splitPeriod, normMarketText } from '../server/marketPeriods.js';
import { getBetBlockReason, liveGoalLineSpec } from '../server/marketRules.js';

// Production case 2026-12-11, Udinese - Frosinone 1-2 at 34': the provider writes the half as "Pjesën e 1re" / "2të".
const row = { id: 'l365-1', status: 'LIVE', live_minute: '34:17', live_home_score: 1, live_away_score: 2,
  live_minute_updated_at: Date.now() - 5000, start_time: new Date(Date.now() - 35 * 60000).toISOString(), home_team: 'Udinese', away_team: 'Frosinone' };
const reason = (name, sel) => getBetBlockReason(row, { id: 'x', name }, { id: sel, name: sel });

describe('half named with an ordinal ending ("1re", "2të")', () => {
  it('is read as the first / second half', () => {
    expect(splitPeriod(normMarketText('Sa Gola Shënohen në Pjesën e 1rë')).period).toBe('H1');
    expect(splitPeriod(normMarketText('Sa gola shenon Udhetuesi ne Pjesen e 2te')).period).toBe('H2');
    expect(liveGoalLineSpec('Sa gola shenon Pritesi ne Pjesen e 1re')).toMatchObject({ period: 'H1', side: 'home' });
  });
  it('half goal line: open while not reached, closed once reached', () => {
    expect(reason('Sa Gola Shënohen në Pjesën e 1re', 'Lart 3.5')).toBeNull();
    expect(reason('Sa Gola Shënohen në Pjesën e 1re', 'Poshte 4.5')).toBeNull();
    expect(reason('Sa Gola Shënohen në Pjesën e 1re', 'Lart 2.5')).toBe('OUTCOME_DECIDED');
  });
  it('half goal range: only the ranges below the goals so far close', () => {
    expect(reason('Sasia Golave në Pjesën e 1rë', '0-1')).toBe('OUTCOME_DECIDED');
    expect(reason('Sasia Golave në Pjesën e 1rë', '2-3')).toBeNull();
    expect(reason('Sasia Golave në Pjesën e 1rë', '4+')).toBeNull();
  });
});
