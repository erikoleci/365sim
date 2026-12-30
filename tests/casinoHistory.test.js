import { describe, it, expect, vi, beforeEach } from 'vitest';
const kv = new Map();
vi.mock('../server/db.js', () => ({ default: { query: vi.fn(async (sql, p) => { if (/^SELECT value FROM kv_store/.test(sql)) return { rows: kv.has(p[0]) ? [{ value: kv.get(p[0]) }] : [] }; if (/^INSERT INTO kv_store/.test(sql)) kv.set(p[0], p[1]); return { rows: [] }; }) } }));
const { historyFrom, historyState, resetHistory, undoReset, clearHistoryCache } = await import('../server/casinoHistory.js');
const { resultsReport } = await import('../server/casinoStats.js');
const { default: db } = await import('../server/db.js');

describe('the casino starts again from zero', () => {
  beforeEach(() => { kv.clear(); clearHistoryCache(); db.query.mockClear(); });
  it('counts everything until it is used, then only from that moment, also after a restart', async () => {
    expect(await historyFrom()).toBe(0); await resetHistory(5000); clearHistoryCache();
    expect(await historyFrom()).toBe(5000); expect(await historyState()).toEqual({ from: 5000, canUndo: true });
  });
  it('can be taken back once, to where it was', async () => {
    await resetHistory(5000); await resetHistory(9000); expect(await undoReset()).toEqual({ from: 5000, canUndo: false });
    await expect(undoReset()).rejects.toThrow(); expect(await historyFrom()).toBe(5000);
  });
  it('deletes no round and touches no balance', async () => {
    await resetHistory(5000); await undoReset(); expect(db.query.mock.calls.every(([sql]) => /kv_store/.test(sql))).toBe(true);
  });
  it('reports count the casino from there, the bets of the period stay whole, and say since when', async () => {
    await resetHistory(5000); const seen = [];
    const pool = { query: async (sql, p) => { seen.push([sql, p]); return { rows: [] }; } };
    const r = await resultsReport(pool, { rangeStart: 100, rangeEnd: 9999, people: [] }); expect(r.casinoFrom).toBe(5000);
    const casino = seen.filter(([s]) => /casino_rounds|ext_casino_bets/.test(s)); const bets = seen.filter(([s]) => !/casino_rounds|ext_casino_bets/.test(s));
    expect(casino).toHaveLength(3); casino.forEach(([, p]) => expect(p[0]).toBe(5000)); bets.forEach(([, p]) => expect(p).not.toContain(5000));
    expect((await resultsReport(pool, { rangeStart: 6000, rangeEnd: 9999, people: [] })).casinoFrom).toBe(null);
  });
});
