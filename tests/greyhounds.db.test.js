// Money on a REAL PostgreSQL:  TEST_DATABASE_URL=postgresql://postgres@localhost:5432/sim_test npx vitest run tests/greyhounds.db.test.js
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { randomUUID } from 'node:crypto';

const URL_ = process.env.TEST_DATABASE_URL;
if (URL_) { process.env.DATABASE_URL = URL_; process.env.PG_POOL_MAX = '12'; }
const ORDERS = ['123456', '214365', '351624', '465132', '516243', '642531', '261354'];

describe.skipIf(!URL_)('greyhound bets on PostgreSQL', () => {
  let pool; let s; let g; let uid; let round = 900000;
  beforeAll(async () => {
    const db = await import('../server/db.js'); pool = db.pool; const { runMigrations } = await import('../server/migrate.js');
    await db.initDb().catch(() => {}); await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_id TEXT'); await db.initDb(); await runMigrations(pool);
    s = await import('../server/greyhounds/store.js'); g = await import('../server/greyhounds/engine.js');
    await pool.query('DELETE FROM greyhound_races'); await pool.query('DELETE FROM greyhound_videos');
    for (const o of ORDERS) await pool.query('INSERT INTO greyhound_videos (file, finish, end_ms, active, created_at) VALUES ($1,$2,13000,true,0)', [randomUUID(), [...o].map(Number)]);
  }, 60000);
  afterAll(async () => { vi.useRealTimers(); await pool?.end(); });
  beforeEach(async () => {
    round += 1; vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(round * g.CYCLE_MS + 1000); uid = `t-${randomUUID()}`;
    await pool.query("INSERT INTO users (id, name, username, password_hash, balance, role, created_at) VALUES ($1,'T',$1,'x',1000,'USER',0)", [uid]);
  });
  const bal = async () => Number((await pool.query('SELECT balance FROM users WHERE id=$1', [uid])).rows[0].balance);
  const all = { 1: 10, 2: 10, 3: 10, 4: 10, 5: 10, 6: 10 };
  const bet = (bets = all, total = 60) => s.placeBets({ userId: uid, round, bets, odds: Object.fromEntries(Object.keys(bets).map((k) => [k, 3])), total });

  it('one race per round, one draw, however many ask at once', async () => {
    const races = await Promise.all(Array.from({ length: 8 }, () => s.getRace(round))); expect(new Set(races.map((r) => JSON.stringify(r.chances))).size).toBe(1);
    expect(await s.drawRace(round)).toBeNull();
    vi.setSystemTime(g.startOf(round)); const p = await Promise.all(Array.from({ length: 8 }, () => s.drawRace(round))); expect(new Set(p.map((x) => x.id)).size).toBe(1);
  });
  it('pays once, only after the video has ended', async () => {
    await s.getRace(round); expect((await bet()).balance).toBe(940);
    vi.setSystemTime(g.startOf(round) + 5000); expect(await s.settle(uid)).toBe(0); expect(await bal()).toBe(940);
    vi.setSystemTime(g.startOf(round) + 14000); const n = await Promise.all([s.settle(uid), s.settle(uid), s.settle()]); expect(n.reduce((a, b) => a + b)).toBe(1); expect(await bal()).toBe(970);
  });
  it('no bet after closing, none after the draw, none above the balance, and the balance stays', async () => {
    await s.getRace(round); expect(await bet({ 1: 5000 }, 5000)).toEqual({ error: 'BALANCE' });
    vi.setSystemTime(g.startOf(round) - g.CLOSE_MS); expect(await bet()).toEqual({ error: 'CLOSED' });
    await s.drawRace(round); vi.setSystemTime(round * g.CYCLE_MS + 1000); expect(await bet()).toEqual({ error: 'CLOSED' }); expect(await bal()).toBe(1000);
  });
  it('two bets at the same moment cannot spend the same credit', async () => {
    await s.getRace(round); const r = await Promise.all([bet({ 1: 700 }, 700), bet({ 2: 700 }, 700)]); expect(r.filter((x) => x.error).length).toBe(1); expect(await bal()).toBe(300);
  });
  it('the one setting for the whole casino does not touch the RTP of Dog Race', async () => {
    const c = await import('../server/casinoProfiles.js'); await c.resetProfile('greyhounds'); await c.saveGlobalProfile({ rtp: 0.01 });
    expect((await c.getProfile('greyhounds')).rtp).toBe(0.7); expect((await c.getProfile('dogs')).rtp).toBe(0.01);
    await c.saveProfile('greyhounds', { rtp: 0.8 }); await c.saveGlobalProfile({ rtp: 0.5 }); expect((await c.getProfile('greyhounds')).rtp).toBe(0.8);
    await pool.query("DELETE FROM kv_store WHERE key LIKE 'casino%profile%'"); c.clearProfileCache();
  });
  it('a euro bet is taken from and paid to the euro wallet, the lek wallet stays', async () => {
    await pool.query('UPDATE users SET balance_eur = 20 WHERE id = $1', [uid]); await s.getRace(round);
    const eur = Object.fromEntries(Object.keys(all).map((k) => [k, 0.5]));
    const r = await s.placeBets({ userId: uid, round, bets: eur, odds: Object.fromEntries(Object.keys(eur).map((k) => [k, 3])), total: 3, currency: 'EUR' }); expect(r).toMatchObject({ balance: 1000, balanceEur: 17 });
    expect(await s.placeBets({ userId: uid, round, bets: { 1: 50 }, odds: { 1: 3 }, total: 50, currency: 'EUR' })).toEqual({ error: 'BALANCE' });
    vi.setSystemTime(g.startOf(round) + 14000); await s.settle(uid);
    const { rows } = await pool.query('SELECT balance, balance_eur FROM users WHERE id=$1', [uid]); expect(Number(rows[0].balance)).toBe(1000); expect(Number(rows[0].balance_eur)).toBe(18.5);
    expect((await pool.query('SELECT currency FROM casino_rounds WHERE user_id=$1', [uid])).rows).toEqual([{ currency: 'EUR' }]);
  });
});
