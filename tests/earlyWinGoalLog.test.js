import { describe, it, expect, vi, beforeEach } from 'vitest';

// Bournemouth - Hull 5.12: the feed showed 1-2 while only Hull had scored (final 0-2); "Gol/JoGol Po" was closed WON after the
// 60 s confirmation. An early WIN now also needs the logged goals to add up to the live score.
let goalsLogged = 2;
const updates = [];
vi.mock('../server/db.js', () => {
  const query = vi.fn(async (sql, params) => {
    const q = String(sql);
    if (/FROM bet_selections bs/.test(q)) return { rows: [{ id: 1297, bet_id: 'b321', match_id: 'm1', market_name: 'Gol/JoGol', selection_id: 'Po', selection_name: 'Po', lh: 1, la: 2, lstatus: '2H', status: 'PENDING' }] };
    if (/COUNT\(\*\)::int AS n FROM match_events/.test(q)) return { rows: [{ n: goalsLogged }] };
    if (/UPDATE bet_selections/.test(q)) { updates.push(params); return { rowCount: 1 }; }
    return { rows: [], rowCount: 0 };
  });
  const client = { query, release: vi.fn() };
  return { default: { connect: async () => client, query } };
});

const { settleLostLiveLegs } = await import('../server/matchSettlement.js');

describe('early WIN needs the goal log', () => {
  beforeEach(() => { updates.length = 0; });
  it('BTTS Yes is NOT closed WON at 1-2 while only 2 goals are logged', async () => {
    goalsLogged = 2;
    const t0 = 1_000_000;
    await settleLostLiveLegs({ now: t0 });
    const r = await settleLostLiveLegs({ now: t0 + 5 * 60_000 });
    expect(r.settledLegs).toBe(0);
    expect(updates).toHaveLength(0);
  });
  it('is closed WON once the 3 goals are logged', async () => {
    goalsLogged = 3;
    const t0 = 2_000_000;
    await settleLostLiveLegs({ now: t0 });
    const r = await settleLostLiveLegs({ now: t0 + 5 * 60_000 });
    expect(updates).toEqual([['WON', 1297]]);
    expect(r.settledLegs === undefined || r.settledLegs >= 0).toBe(true);
  });
});
