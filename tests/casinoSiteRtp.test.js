import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';
// An admin sets the RTP of his own players once; only the super admin opens it again. Real routes, tables in memory.
const m = vi.hoisted(() => {
  const mk = (id, role, admin_id = null) => [id, { id, username: id, name: id, role, admin_id, is_active: true, balance: 1e6, balance_eur: 0, account_currency: 'BOTH' }];
  const users = new Map([mk('s', 'SUPER_ADMIN'), mk('a1', 'ADMIN'), mk('a2', 'ADMIN'), mk('g1', 'AGENT', 'a1'), mk('u1', 'USER', 'a1'), mk('u2', 'USER', 'a2'), mk('u0', 'USER')]);
  const kv = new Map([['casino_access', 'all']]);
  const query = async (sql, p = []) => {
    const s = String(sql).replace(/\s+/g, ' ').trim();
    if (s.startsWith('SELECT value FROM kv_store')) return { rows: kv.has(p[0]) ? [{ value: kv.get(p[0]) }] : [] };
    if (s.startsWith('INSERT INTO kv_store')) {
      if (s.includes('WHERE kv_store.value LIKE') && kv.has(p[0]) && !kv.get(p[0]).includes('"open":true')) return { rows: [], rowCount: 0 };
      kv.set(p[0], p[1]); return { rows: [], rowCount: 1 };
    }
    if (s.startsWith('UPDATE kv_store')) { kv.set(p[0], p[1]); return { rows: [], rowCount: 1 }; }
    if (s.includes('LEFT JOIN kv_store k')) return { rows: [...users.values()].filter((u) => u.role === 'ADMIN').map((u) => ({ ...u, value: kv.get(p[0] + u.id) ?? null })) };
    if (s.includes('FROM users WHERE id = $1')) { const u = users.get(p[0]); return { rows: u ? [{ ...u, bal: u.balance }] : [] }; }
    if (s.includes('COUNT(DISTINCT user_id)')) return { rows: [{ players: 0, rounds: 0 }] };
    return { rows: [], rowCount: 0 };
  };
  return { users, kv, pool: { query, connect: async () => ({ query, release() {} }) } };
});
vi.mock('../server/db.js', () => ({ default: m.pool, pool: m.pool }));
const { JWT_SECRET } = await import('../server/routes/auth.js');
const casino = (await import('../server/routes/casino.js')).default;
const admin = (await import('../server/routes/admin.js')).default;
let server; let url;
beforeAll(async () => { const app = express(); app.use(express.json()); app.use('/c', casino); app.use('/admin', admin); await new Promise((ok) => { server = app.listen(0, () => { url = `http://127.0.0.1:${server.address().port}`; ok(); }); }); });
afterAll(() => new Promise((ok) => server.close(ok)));
const call = async (who, method, path, body) => {
  const u = m.users.get(who);
  const r = await fetch(url + path, { method, headers: { authorization: `Bearer ${jwt.sign({ id: u.id, username: u.username, role: u.role }, JWT_SECRET)}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
};
const rtpOf = async (who, id = 'hot-fruits') => (await call(who, 'GET', '/c/slot-games')).json.games.find((g) => g.id === id).rtp;
const set = (who, percent) => call(who, 'PUT', '/admin/casino/my-rtp', { percent });

describe('RTP of an admin site', () => {
  it('is asked for, set once, locked, and opened again only by the super admin', async () => {
    const before = await rtpOf('u0');
    expect((await call('a1', 'GET', '/admin/casino/my-rtp')).json).toEqual({ needed: true, rtp: null, locked: false });
    for (const bad of [0, 101, -5, '30', null]) expect((await set('a1', bad)).status).toBe(400);
    const two = await Promise.all([set('a1', 55), set('a1', 60)]); // two clicks at once: one wins
    expect(two.map((r) => r.status).sort()).toEqual([200, 409]);
    const won = two.find((r) => r.status === 200).json.rtp * 100;
    // his players, his agents and he himself, in every slot
    expect(await rtpOf('u1')).toBeCloseTo(won, 1); expect(await rtpOf('g1')).toBeCloseTo(won, 1); expect(await rtpOf('a1', 'golden-bull')).toBeCloseTo(won, 1);
    // nobody else
    expect(await rtpOf('u2')).toBe(before); expect(await rtpOf('u0')).toBe(before); expect(await rtpOf('s')).toBe(before);
    expect((await set('a1', 10)).status).toBe(409);
    for (const who of ['a1', 'a2']) expect((await call(who, 'POST', '/admin/casino/site-rtp/a1/reopen')).status).toBe(403);
    expect((await call('a1', 'GET', '/admin/casino/site-rtp')).status).toBe(403); expect((await set('u1', 90)).status).toBe(403);
    expect((await call('s', 'POST', '/admin/casino/site-rtp/a2/reopen')).status).toBe(404); // nothing chosen yet
    expect((await call('s', 'POST', '/admin/casino/site-rtp/a1/reopen')).json.admins[0].open).toBe(true);
    expect(await rtpOf('u1')).toBeCloseTo(won, 1); // the old choice stays until the new one
    expect((await call('a1', 'GET', '/admin/casino/my-rtp')).json.needed).toBe(true);
    expect((await set('a1', 40)).status).toBe(200);
    expect(await rtpOf('u1')).toBeCloseTo(40, 1); expect((await set('a1', 41)).status).toBe(409);
  });
  it('demo tables are marked and touch no wallet; the list of wins holds no invented player', async () => {
    const { json } = await call('u1', 'GET', '/c/live-slots');
    expect(json.tables).toHaveLength(8); expect(new Set(json.tables.map((t) => t.game)).size).toBe(8);
    for (const t of json.tables) { expect(t.demo).toBe(true); expect(t.grid.length).toBeGreaterThan(2); expect(t.payout).toBeGreaterThanOrEqual(0); }
    expect(m.users.get('u1').balance).toBe(1e6);
    expect((await call('u1', 'GET', '/c/live')).json).toEqual({ feed: [], playersLastHour: 0, roundsLastHour: 0 });
  });
});
