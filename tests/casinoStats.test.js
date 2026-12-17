import { describe, it, expect } from 'vitest';
import { buildResultRows, sumResultRows } from '../server/casinoStats.js';

describe('casino vs bets per player', () => {
  const people = [{ id: 'u1', name: 'A', username: 'a', agent_id: 'g1' }, { id: 'u2', name: 'B', username: 'b', agent_id: 'g1' }];
  const bets = [{ userId: 'u1', currency: 'ALL', tickets: 3, xhiro: 1000, fitim: 400 }, { userId: 'u2', currency: 'EUR', tickets: 1, xhiro: 10, fitim: 30 }];
  const casino = [{ userId: 'u1', currency: 'ALL', rounds: 20, stake: 500, payout: 800 }, { userId: 'u9', currency: 'ALL', rounds: 1, stake: 5, payout: 0 }];
  it('keeps bets and casino apart, net from the player side', () => {
    const rows = buildResultRows(people, bets, casino);
    expect(rows[0].ALL.bets).toEqual({ tickets: 3, stake: 1000, won: 400, net: -600 });
    expect(rows[0].ALL.casino).toEqual({ rounds: 20, stake: 500, payout: 800, net: 300 });
    expect(rows[1].EUR.bets.net).toBe(20);
    expect(rows[1].ALL.casino.rounds).toBe(0);
  });
  it('totals add up and a player outside the scope is ignored', () => {
    const t = sumResultRows(buildResultRows(people, bets, casino));
    expect(t.ALL.casino.net).toBe(300);
    expect(t.ALL.bets.net).toBe(-600);
    expect(t.EUR.bets.won).toBe(30);
  });
});

import { resultsReport } from '../server/casinoStats.js';
describe('casino hidden until the super admin opens it', () => {
  it('does not read the casino at all when it is not shown', async () => {
    const queries = [];
    const pool = { query: async (sql) => { queries.push(sql); return { rows: [] }; } };
    const people = [{ id: 'u1', name: 'A', username: 'a', agent_id: null }];
    const hidden = await resultsReport(pool, { rangeStart: 0, rangeEnd: 1, people, showCasino: false });
    expect(hidden.casinoVisible).toBe(false);
    expect(queries.some((q) => /casino_rounds/.test(q))).toBe(false);
    const shown = await resultsReport(pool, { rangeStart: 0, rangeEnd: 1, people, showCasino: true });
    expect(shown.casinoVisible).toBe(true);
    expect(queries.some((q) => /casino_rounds/.test(q))).toBe(true);
  });
});

describe('the agent himself is a row too', () => {
  it('carries the agent flag and his own casino play', () => {
    const people = [{ id: 'ag', name: 'Ag', username: 'ag', role: 'AGENT', agent_id: 'ag' }, { id: 'u1', name: 'A', username: 'a', role: 'USER', agent_id: 'ag' }];
    const rows = buildResultRows(people, [], [{ userId: 'ag', currency: 'ALL', rounds: 3, stake: 300, payout: 100 }]);
    expect(rows[0].self).toBe(true);
    expect(rows[0].ALL.casino).toEqual({ rounds: 3, stake: 300, payout: 100, net: -200 });
    expect(rows[1].self).toBe(false);
  });
});
