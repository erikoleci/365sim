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
