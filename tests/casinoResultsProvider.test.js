import { describe, it, expect, vi } from 'vitest';
import { casinoMetrics, providerParam } from '../server/casinoStats.js';

const range = { rangeStart: 1, rangeEnd: 2, adminId: 'A', agentId: null };
describe('casino results by provider', () => {
  it('only knows own / ag / hzura, anything else is "all"', () => {
    expect(['own', 'ag', 'hzura'].map(providerParam)).toEqual(['own', 'ag', 'hzura']);
    expect(['', 'x', undefined, 'AG'].map(providerParam)).toEqual(['', '', '', '']);
  });
  it('AG reads only the settled AG bets of the scope', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ user_id: 'u1', currency: 'EUR', rounds: 3, stake: '10.00', payout: '4.50' }] });
    const rows = await casinoMetrics({ query }, { ...range, provider: 'ag' });
    expect(rows).toEqual([{ userId: 'u1', currency: 'EUR', rounds: 3, stake: 10, payout: 4.5 }]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toMatch(/ext_casino_bets/); expect(query.mock.calls[0][0]).toMatch(/'SETTLED'/);
    expect(query.mock.calls[0][1]).toEqual([1, 2, 'A', null, 'ag']);
  });
  it('"all" adds our own games and both providers', async () => {
    const query = vi.fn(async (sql, p) => ({ rows: [{ user_id: 'u1', currency: 'ALL', rounds: 1, stake: '1', payout: '0' }] }));
    const rows = await casinoMetrics({ query }, { ...range, provider: '' });
    expect(rows).toHaveLength(3); expect(query).toHaveBeenCalledTimes(3);
  });
  it('own = only the casino_rounds query', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await casinoMetrics({ query }, { ...range, provider: 'own' });
    expect(query).toHaveBeenCalledTimes(1); expect(query.mock.calls[0][0]).toMatch(/casino_rounds/);
  });
});
