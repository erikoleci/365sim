import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';
// The real route with a wallet in memory: what is taken and paid, what the frames show, and who may open a draft.
const m = vi.hoisted(() => {
  const users = new Map([['s', { id: 's', username: 'boss', role: 'SUPER_ADMIN', is_active: true, balance: 1e6, balance_eur: 0, account_currency: 'BOTH' }], ['u', { id: 'u', username: 'user', role: 'USER', is_active: true, balance: 1e6, balance_eur: 0, account_currency: 'BOTH' }]]);
  const rounds = [];
  const query = async (sql, p = []) => {
    const s = String(sql).replace(/\s+/g, ' ').trim();
    if (/^(BEGIN|COMMIT|ROLLBACK)/.test(s)) return { rows: [] };
    if (s.startsWith('UPDATE users SET balance = balance - $1 + $2')) { const u = users.get(p[2]); u.balance = Math.round((u.balance - p[0] + p[1]) * 100) / 100; return { rows: [] }; }
    if (s.startsWith('INSERT INTO casino_rounds')) { rounds.push({ game: p[2], stake: p[4], payout: p[5] }); return { rows: [] }; }
    if (s.includes('FROM kv_store')) return { rows: p[0] === 'casino_access' ? [{ value: 'all' }] : [] };
    if (s.includes('FROM users WHERE id = $1')) { const u = users.get(p[0]); return { rows: u ? [{ ...u, bal: u.balance }] : [] }; }
    return { rows: [] };
  };
  return { users, rounds, pool: { query, connect: async () => ({ query, release() {} }) } };
});
vi.mock('../server/db.js', () => ({ default: m.pool, pool: m.pool }));
const { JWT_SECRET } = await import('../server/routes/auth.js');
const router = (await import('../server/routes/casino.js')).default;
const { MODEL_GAMES } = await import('../server/slots/modelGames.js');
let server; let url;
beforeAll(async () => { const app = express(); app.use(express.json()); app.use('/c', router); await new Promise((ok) => { server = app.listen(0, () => { url = `http://127.0.0.1:${server.address().port}/c`; ok(); }); }); });
afterAll(() => new Promise((ok) => server.close(ok)));
const call = async (who, method, path, body) => { const u = m.users.get(who); const r = await fetch(url + path, { method, headers: { authorization: `Bearer ${jwt.sign({ id: u.id, username: u.username, role: u.role }, JWT_SECRET)}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, json: await r.json() }; };

describe('spins of the model games over the real route', () => {
  it('wallet, prize and frames agree to the cent in every game', async () => {
    for (const g of MODEL_GAMES) for (let i = 0; i < 25; i += 1) {
      const before = m.users.get('s').balance; const { status, json } = await call('s', 'POST', `/slot-games/${g.id}/spin`, { stake: 100, currency: 'ALL' });
      expect(status, `${g.id} ${JSON.stringify(json)}`).toBe(200);
      expect(json.frames.reduce((a, f) => a + f.win, 0)).toBeCloseTo(json.payout, 2);
      expect(m.users.get('s').balance).toBeCloseTo(before - 100 + json.payout, 2); expect(json.balance).toBeCloseTo(before - 100 + json.payout, 2);
      expect(m.rounds[m.rounds.length - 1]).toEqual({ game: g.id, stake: 100, payout: json.payout });
    }
  }, 60000);
  it('a player neither sees nor opens a draft', async () => {
    const drafts = MODEL_GAMES.filter((g) => g.draft); const u = (await call('u', 'GET', '/slot-games')).json.games; const s = (await call('s', 'GET', '/slot-games')).json.games;
    expect(s).toHaveLength(115); expect(u).toHaveLength(115 - drafts.length); expect(u.some((g) => g.draft)).toBe(false);
    for (const g of drafts.slice(0, 3)) expect((await call('u', 'POST', `/slot-games/${g.id}/spin`, { stake: 100, currency: 'ALL' })).status).toBe(404);
  });
});
