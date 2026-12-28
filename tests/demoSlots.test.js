import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import { readFileSync } from 'node:fs';

const kv = {};
let role = 'user';
vi.mock('../server/db.js', () => ({ default: { query: vi.fn(async (sql, p) => {
  if (sql.startsWith('SELECT')) return { rows: p[0] in kv ? [{ value: kv[p[0]] }] : [] };
  [, kv[p[0]]] = p; return { rows: [] };
}) } }));
vi.mock('../server/routes/auth.js', () => ({ requireAuth: (req, _res, next) => { req.user = { id: 'u1', role }; next(); } }));
vi.mock('../server/auditLog.js', () => ({ logAudit: vi.fn() }));
const { demoGames, demoProviders, DEMO_FRAME_SOURCES } = await import('../server/demoslots/catalog.js');
const { default: router } = await import('../server/routes/demoSlots.js');

let base; let server;
beforeAll(async () => { const app = express(); app.use(express.json(), router); server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
afterAll(() => server.close());
beforeEach(() => { for (const k of Object.keys(kv)) delete kv[k]; role = 'user'; });
const put = (mode) => fetch(`${base}/admin/access`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode }) });

describe('free demo slots', () => {
  it('the list is complete, without duplicates, and only opens the launcher', () => {
    expect(new Set(demoGames.map((g) => g.id)).size).toBe(demoGames.length);
    const codes = demoProviders.map((p) => p.code);
    for (const g of demoGames) {
      expect(codes).toContain(g.provider); expect(g.name).toBeTruthy();
      expect(g.url).toMatch(/^https:\/\/gameserver\.exactplay\.com\/game\/[a-z0-9-]+\/[a-z0-9-]+$/);
      expect(g.image).toMatch(/^https:\/\/s3\.exactplay\.com\//);
    }
    for (const p of demoProviders) expect(p.games).toBeGreaterThan(0);
  });
  it('frames only named https hosts, no wildcard', () => { for (const s of DEMO_FRAME_SOURCES) expect(s).toMatch(/^https:\/\/[a-z0-9.-]+$/); });
  it('is hidden from players until both the casino and the demos are open to all', async () => {
    const seen = async () => (await (await fetch(base)).json());
    expect(await seen()).toEqual({ visible: false, providers: [], games: [] });
    kv.casino_demo_access = 'all'; expect((await seen()).visible).toBe(false);
    kv.casino_access = 'all'; expect((await seen()).games.length).toBe(demoGames.length);
    kv.casino_demo_access = 'off'; expect((await seen()).visible).toBe(false);
  });
  it('only the super admin changes the switch, and only to a known value', async () => {
    expect((await put('all')).status).toBe(403);
    role = 'SUPER_ADMIN';
    expect((await fetch(base).then((r) => r.json())).visible).toBe(true); // default: super admin only
    expect((await put('everyone')).status).toBe(400);
    expect(await (await put('all')).json()).toEqual({ access: 'all' }); expect(kv.casino_demo_access).toBe('all');
  });
  it('never touches a balance', () => {
    for (const f of ['server/demoslots/catalog.js', 'server/routes/demoSlots.js']) expect(readFileSync(f, 'utf8')).not.toMatch(/ledger|wallet|users SET|balance\s*=/i);
  });
});
