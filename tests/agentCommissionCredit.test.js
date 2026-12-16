import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

// ---------- pure parts (no database) ----------
describe('nightly agent commission credit: planning', async () => {
  vi.resetModules();
  vi.doMock('../server/db.js', () => ({ pool: { query: async () => ({ rows: [] }) }, default: { query: async () => ({ rows: [] }) } }));
  const { planMoves, lastLocalMidnight, creditStart } = await import('../server/agentCommissionCredit.js');
  it('local midnight is Tirana midnight', () => {
    expect(new Date(lastLocalMidnight(Date.parse('2026-12-16T23:30:00Z'))).toISOString()).toBe('2026-12-16T23:00:00.000Z'); // 00:30 on the 17th in Tirana
    expect(new Date(lastLocalMidnight(Date.parse('2026-12-16T22:30:00Z'))).toISOString()).toBe('2026-12-15T23:00:00.000Z');
    expect(new Date(creditStart({ COMMISSION_CREDIT_START: '2026-12-16' })).toISOString()).toBe('2026-12-15T23:00:00.000Z');
  });
  it('nets credits and take-backs per agent and currency, never pushing a credit below zero', () => {
    const bal = new Map([['a1', { ALL: 0, EUR: 0 }], ['a2', { ALL: 500, EUR: 0 }]]);
    const moves = planMoves(
      [{ bet_id: 'b1', agent_id: 'a1', currency: 'ALL', amount: '40' }, { bet_id: 'b2', agent_id: 'a1', currency: 'EUR', amount: '0.8' }],
      [{ bet_id: 'b0', agent_id: 'a1', currency: 'ALL', amount: '100' }, { bet_id: 'b9', agent_id: 'a2', currency: 'ALL', amount: '30' }],
      bal);
    const a1all = moves.find((m) => m.agentId === 'a1' && m.currency === 'ALL');
    expect(a1all).toMatchObject({ credit: 40, applyReversals: false, net: 40 }); // 40 - 100 with 0 credit: the take-back waits
    expect(moves.find((m) => m.agentId === 'a1' && m.currency === 'EUR')).toMatchObject({ credit: 0.8, net: 0.8 });
    expect(moves.find((m) => m.agentId === 'a2')).toMatchObject({ credit: 0, reverse: 30, applyReversals: true, net: -30 });
  });
});

// ---------- against a real PostgreSQL (SCORES365_TEST_DATABASE_URL, see scores365Db.integration.test.js) ----------
const URL = process.env.SCORES365_TEST_DATABASE_URL;
(URL ? describe : describe.skip)('nightly agent commission credit: real database', () => {
  let pool, mod;
  const D = Date.parse('2026-12-16T10:00:00Z'); // a ticket time on the 16th
  const AFTER_MIDNIGHT = Date.parse('2026-12-16T23:10:00Z'); // 00:10 on the 17th, Tirana
  beforeAll(async () => {
    vi.resetModules();
    vi.doUnmock('../server/db.js');
    process.env.DATABASE_URL = URL;
    process.env.COMMISSION_CREDIT_START = '2026-12-16';
    const db = await import('../server/db.js');
    pool = db.pool;
    await db.initDb().catch(() => {});
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_id TEXT');
    await db.initDb();
    await (await import('../server/migrate.js')).runMigrations(pool);
    mod = await import('../server/agentCommissionCredit.js');
    await pool.query("DELETE FROM agent_commission_credits; DELETE FROM transactions WHERE type LIKE 'COMMISSION%'; DELETE FROM bet_selections WHERE bet_id LIKE 'cc-%'; DELETE FROM bets WHERE id LIKE 'cc-%'; DELETE FROM users WHERE id LIKE 'cc-%'");
    await pool.query(`INSERT INTO users (id, name, username, password_hash, role, created_at, balance, balance_eur) VALUES
      ('cc-adm','Adm','cc-adm','x','ADMIN',0,0,0), ('cc-ag','Ag','cc-ag','x','AGENT',0,0,0),
      ('cc-u1','U1','cc-u1','x','USER',0,0,0), ('cc-u2','U2','cc-u2','x','USER',0,0,0)`);
    await pool.query("UPDATE users SET admin_id = 'cc-adm' WHERE id IN ('cc-ag','cc-u1','cc-u2'); UPDATE users SET agent_id = 'cc-ag' WHERE id = 'cc-u1'");
    const bet = (id, user, stake, status, at, cur = 'ALL') => pool.query(
      `INSERT INTO bets (id, user_id, type, stake, total_odds, potential_return, status, created_at, currency) VALUES ($1,$2,'SINGLE',$3,2,$7,$4,$5,$6)`, [id, user, stake, status, at, cur, stake * 2]);
    const sel = (betId, market) => pool.query(`INSERT INTO bet_selections (bet_id, match_id, match_home, match_away, market_id, market_name, selection_id, selection_name, odds) VALUES ($1,'m','A','B','x',$2,'1','1',2)`, [betId, market]);
    await bet('cc-1', 'cc-u1', 1000, 'PENDING', D); await sel('cc-1', '1X2'); // 4% = 40
    await bet('cc-2', 'cc-u1', 500, 'LOST', D); await sel('cc-2', '1X2'); await sel('cc-2', 'Gol/Gol'); // 8% = 40
    await bet('cc-3', 'cc-ag', 200, 'WON', D); await sel('cc-3', '1X2'); // agent's own ticket: 8
    await bet('cc-4', 'cc-u1', 10, 'WON', D, 'EUR'); await sel('cc-4', '1X2'); // 0.40 EUR
    await bet('cc-5', 'cc-u1', 1000, 'CANCELLED', D); // nothing
    await bet('cc-6', 'cc-u1', 1000, 'LOST', Date.parse('2026-12-15T10:00:00Z')); // before the start: nothing
    await bet('cc-7', 'cc-u2', 1000, 'LOST', D); // a player with no agent: nothing
    await bet('cc-8', 'cc-u1', 1000, 'PENDING', Date.parse('2026-12-16T23:05:00Z')); // after midnight: the next night
  }, 60000);
  afterAll(async () => { if (pool) await pool.end(); });

  const balance = async () => (await pool.query("SELECT balance, balance_eur FROM users WHERE id = 'cc-ag'")).rows[0];

  it('nothing before the night is over', async () => {
    expect((await mod.runCommissionCredit({ now: Date.parse('2026-12-16T20:00:00Z') })).credited || 0).toBe(0);
  });
  it('after 00:00 the day\'s commission is added to the agent\'s credit, once', async () => {
    const r = await mod.runCommissionCredit({ now: AFTER_MIDNIGHT });
    expect(r.credited).toBe(88.4);
    expect(await balance()).toMatchObject({ balance: 88, balance_eur: 0.4 });
    const again = await mod.runCommissionCredit({ now: AFTER_MIDNIGHT + 600000 });
    expect(again.credited).toBe(0);
    expect(await balance()).toMatchObject({ balance: 88 });
    const hist = await mod.agentCommissionHistory('cc-ag');
    expect(hist.map((h) => [h.kind, h.currency, h.amount, h.day])).toEqual(expect.arrayContaining([['CREDIT', 'ALL', 88, '2026-12-16'], ['CREDIT', 'EUR', 0.4, '2026-12-16']]));
  });
  it('a ticket cancelled later takes its commission back', async () => {
    await pool.query("UPDATE bets SET status = 'CANCELLED' WHERE id = 'cc-1'");
    const r = await mod.runCommissionCredit({ now: AFTER_MIDNIGHT + 1200000 });
    expect(r.reversed).toBe(40);
    expect(await balance()).toMatchObject({ balance: 48 });
    expect((await mod.runCommissionCredit({ now: AFTER_MIDNIGHT + 1800000 })).reversed).toBe(0); // once
  });
  it('a take-back larger than the credit waits for the next commission instead of going negative', async () => {
    await pool.query("UPDATE users SET balance = 0 WHERE id = 'cc-ag'");
    await pool.query("UPDATE bets SET status = 'VOID' WHERE id = 'cc-2'");
    const r = await mod.runCommissionCredit({ now: AFTER_MIDNIGHT + 2400000 });
    expect(r.reversed).toBe(0);
    expect(await balance()).toMatchObject({ balance: 0 });
    // next night: the 1000 placed after midnight earns 40, the waiting 40 is netted
    const next = await mod.runCommissionCredit({ now: Date.parse('2026-12-17T23:10:00Z') });
    expect(next).toMatchObject({ credited: 40, reversed: 40 });
    expect(await balance()).toMatchObject({ balance: 0 });
  });
});
