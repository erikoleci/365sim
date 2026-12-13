import { describe, it, expect } from 'vitest';
import { getBetBlockReason, eventOrderOrdinal } from '../server/marketRules.js';

const row = (home, away, minute = '60:00') => ({
  id: 'm1', home_team: 'Atletico Madrid', away_team: 'Valencia', start_time: new Date(Date.now() - 60 * 60000).toISOString(),
  status: 'LIVE', live_status: '2H', live_minute: minute, live_home_score: home, live_away_score: away,
  ht_home: null, ht_away: null, live_minute_updated_at: Date.now(),
});
const reason = (market, option, r) => getBetBlockReason(r, { id: 'x_' + market, name: market }, { id: option, name: option });

describe('"Shenon golin e peste (skuadra)" in play', () => {
  it('is the 5th goal of the match, not the half-1 form', () => {
    expect(eventOrderOrdinal('Shenon golin e peste (skuadra)')).toEqual({ kind: 'goal', n: 5 });
    expect(eventOrderOrdinal('Shenon Golin e 1 Pjesa1')).toBeNull();
  });
  it('is open for 1 / X / 2 while exactly 4 goals are in (2-2)', () => {
    for (const o of ['1', 'X', '2']) expect(reason('Shenon golin e peste (skuadra)', o, row(2, 2))).toBeNull();
  });
  it('closes once the 5th goal is in, or while fewer than 4 goals are in', () => {
    expect(reason('Shenon golin e peste (skuadra)', '1', row(3, 2))).toBe('OUTCOME_DECIDED');
    expect(reason('Shenon golin e peste (skuadra)', '1', row(1, 2))).toBe('OUTCOME_DECIDED');
  });
  it('never offers a player as a side', () => {
    expect(reason('Shenon golin e peste (skuadra)', 'Griezmann', row(2, 2))).toBe('NOT_VERIFIABLE_LIVE');
  });
  it('works for the 3rd and 4th goal too', () => {
    expect(reason('Shenon golin e trete (skuadra)', '2', row(1, 1))).toBeNull();
    expect(reason('Shenon golin e katert (skuadra)', '2', row(1, 1))).toBe('OUTCOME_DECIDED');
  });
});
