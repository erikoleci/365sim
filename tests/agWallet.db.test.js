// The wallet on a REAL PostgreSQL (row locks and unique keys cannot be mocked honestly). Runs only with a throw-away database:
//   TEST_DATABASE_URL=postgresql://postgres@localhost:5432/sim_test npx vitest run tests/agWallet.db.test.js
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';

const URL_ = process.env.TEST_DATABASE_URL;
if (URL_) { process.env.DATABASE_URL = URL_; process.env.PG_POOL_MAX = '12'; }

describe.skipIf(!URL_)('AG single wallet on PostgreSQL', () => {
  let pool; let w; let server; let base; let cfg; let sign; let pid; let uid; let close;
  const contract = { timestampFormat: 'ms', callbacks: ['balance', 'player', 'bet', 'win', 'cancel'], currencies: { ALL: 'AL_ALL', EUR: 'DE_EUR' }, playerResponse: { playerId: 'playerId', currencyCode: 'currencyCode' } };

  beforeAll(async () => {
    ({ pool } = await import('../server/db.js'));
    const { initDb } = await import('../server/db.js'); const { runMigrations } = await import('../server/migrate.js');
    // An EMPTY database: initDb() stops at users.admin_id, which only comes with a migration (known, see scores365Db.integration.test.js).
    await initDb().catch(() => {}); await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_id TEXT');
    await initDb(); await runMigrations(pool);
    w = await import('../server/extcasino/wallet.js');
    ({ sign } = await import('../server/extcasino/ag/sign.js'));
    const { loadAgConfig } = await import('../server/extcasino/ag/config.js');
    const { createAgCallbackRouter } = await import('../server/extcasino/ag/callbacks.js');
    const { setCasinoAccess } = await import('../server/casinoAccess.js'); const { setAgAccess } = await import('../server/extcasino/ag/access.js');
    close = async (open) => { await setAgAccess(open ? 'all' : 'off'); };
    await setCasinoAccess('all');
    const express = (await import('express')).default;
    cfg = loadAgConfig({ AG_ENABLED: '1', AG_BASE_URL: 'https://ag.example', AG_MERCHANT_CODE: 'M1', AG_SECRET_KEY: 'k', AG_CONTENT_PROCESSING_TYPE: 'x', AG_CONTRACT: JSON.stringify(contract) });
    const app = express(); app.use('/api/ag-wallet', createAgCallbackRouter({ getConfig: () => cfg, pool }));
    server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/ag-wallet`;
  }, 60000);
  afterAll(async () => { server?.close(); await pool?.end(); });
  beforeEach(async () => {
    await close(true);
    uid = `t-${randomUUID()}`;
    await pool.query("INSERT INTO users (id, name, username, password_hash, balance, balance_eur, role, created_at) VALUES ($1,'T',$1,'x',100,50,'USER',$2)", [uid, Date.now()]);
    pid = await w.playerIdFor('ag', uid);
  });

  const bal = async () => { const { rows } = await pool.query('SELECT balance, balance_eur FROM users WHERE id = $1', [uid]); return [Number(rows[0].balance), Number(rows[0].balance_eur)]; };
  const tx = (o = {}) => ({ reqTraceId: randomUUID(), playerId: pid, currencyCode: 'AL_ALL', gameCode: 'g1', transactionId: randomUUID(), roundId: randomUUID(), betId: randomUUID(), ...o });
  const settle = (o = {}) => ({ ...tx(), betAmount: '10.00', winAmount: '18.50', isFree: false, isEnd: true, betTime: '2026-08-08T10:00:00Z', settledTime: '2026-08-08T10:00:08Z', type: 'bet_win', ...o });
  const call = async (path, payload, { key = 'k', nonce = randomUUID(), at = Date.now(), tamper, merchant = 'M1' } = {}) => {
    const body = JSON.stringify(payload); const timestamp = String(at);
    const res = await fetch(base + path, { method: 'POST', body: tamper ? body.replace(...tamper) : body, headers: { 'Content-Type': 'application/json', 'X-MERCHANT-CODE': merchant, 'X-TIMESTAMP': timestamp, 'X-NONCE': nonce, 'X-CONTENT-PROCESSING-TYPE': 'x', 'X-SIGN': sign({ merchantCode: merchant, timestamp, nonce, body, secretKey: key }) } });
    return { http: res.status, ...(await res.json()) };
  };

  it("AG's published example: 100.00 - 10.00 + 18.50 = 108.50, and the retry answers the same and pays once", async () => {
    const s = settle();
    const a = await call('/wallet/win', s);
    expect(a).toMatchObject({ http: 200, code: 'C10000', success: true, data: { balance: '108.50' } });
    const b = await call('/wallet/win', { ...s, reqTraceId: randomUUID() });
    expect(b.data).toEqual(a.data);
    expect(await bal()).toEqual([108.5, 50]);
  });
  it('the retry returns the balance of the original result even after later play', async () => {
    const s = settle(); await call('/wallet/win', s); await call('/wallet/win', settle());
    expect((await call('/wallet/win', s)).data.balance).toBe('108.50');
    expect(await bal()).toEqual([117, 50]);
  });
  it('same transactionId with another amount, or for another player, is refused and moves nothing', async () => {
    const s = settle(); await call('/wallet/win', s);
    expect((await call('/wallet/win', { ...s, winAmount: '999.00' })).code).toBe('C10002');
    const first = uid; const other = `t-${randomUUID()}`;
    await pool.query("INSERT INTO users (id, name, username, password_hash, balance, role, created_at) VALUES ($1,'O',$1,'x',100,'USER',1)", [other]);
    expect((await call('/wallet/win', { ...s, playerId: await w.playerIdFor('ag', other), betId: randomUUID() })).code).toBe('C10002');
    uid = first; expect(await bal()).toEqual([108.5, 50]);
  });
  it('the euro wallet is separate from the lek wallet', async () => {
    expect((await call('/wallet/win', settle({ currencyCode: 'DE_EUR' }))).data.balance).toBe('58.50');
    expect(await bal()).toEqual([100, 58.5]);
    expect((await call('/wallet/win', settle({ currencyCode: 'USD' }))).code).toBe('C10002');
    await pool.query("UPDATE users SET account_currency = 'ALL' WHERE id = $1", [uid]);
    expect((await call('/wallet/win', settle({ currencyCode: 'DE_EUR' }))).code).toBe('G30001');
  });
  it('bet, then win, then the report row', async () => {
    const t = tx();
    expect((await call('/wallet/bet', { ...t, betAmount: '30.00' })).data.balance).toBe('70.00');
    expect((await call('/wallet/win', settle({ ...t, transactionId: randomUUID(), betAmount: '30.00', winAmount: '45.10', type: 'win' }))).data.balance).toBe('115.10');
    const { rows } = await pool.query("SELECT game, stake, payout, status FROM casino_rounds WHERE id = $1", [`ag:${t.betId}`]);
    expect(rows).toEqual([{ game: 'ag:g1', stake: 30, payout: 45.1, status: 'FINISHED' }]);
  });
  it('a stake above the credit is refused for good, even with a big win in the same callback or after a top-up', async () => {
    const s = settle({ betAmount: '100.01', winAmount: '500.00' });
    expect((await call('/wallet/win', s)).code).toBe('G30003');
    const b = { ...tx(), betAmount: '100.01' };
    expect((await call('/wallet/bet', b)).code).toBe('G30003');
    await pool.query('UPDATE users SET balance = 1000 WHERE id = $1', [uid]);
    expect((await call('/wallet/bet', b)).code).toBe('G30003');
    expect((await call('/wallet/win', s)).code).toBe('G30003');
    expect(await bal()).toEqual([1000, 50]);
  });
  it('rollback gives the stake back once, whatever id repeats it; a win after it is refused', async () => {
    const t = tx(); await call('/wallet/bet', { ...t, betAmount: '40.00' });
    const c = { ...t, transactionId: randomUUID() };
    expect((await call('/wallet/cancel', c)).data.balance).toBe('100.00');
    await call('/wallet/cancel', c); await call('/wallet/cancel', { ...c, transactionId: randomUUID() });
    expect(await bal()).toEqual([100, 50]);
    expect((await call('/wallet/win', settle({ ...t, transactionId: randomUUID(), type: 'win' }))).code).toBe('C10002');
    expect(await bal()).toEqual([100, 50]);
  });
  it('a rollback that arrives before its bet blocks the late bet', async () => {
    const t = tx();
    expect((await call('/wallet/cancel', { ...t, transactionId: randomUUID() })).data.balance).toBe('100.00');
    expect((await call('/wallet/bet', { ...t, betAmount: '40.00' })).code).toBe('C10002');
    expect(await bal()).toEqual([100, 50]);
  });
  it('a paid bet is not rolled back automatically', async () => {
    const s = settle(); await call('/wallet/win', s);
    expect((await call('/wallet/cancel', { ...s, transactionId: randomUUID() })).code).toBe('C10002');
    expect(await bal()).toEqual([108.5, 50]);
  });
  it('a stake is never taken twice for one betId; a win before its bet can be retried', async () => {
    const t = tx(); const win = settle({ ...t, transactionId: randomUUID(), type: 'win', winAmount: '5.00' });
    expect((await call('/wallet/win', win)).code).toBe('C10002');
    await call('/wallet/bet', { ...t, betAmount: '10.00' });
    expect((await call('/wallet/win', win)).data.balance).toBe('95.00');
    expect((await call('/wallet/win', settle({ betId: t.betId }))).code).toBe('C10002');
    expect(await bal()).toEqual([95, 50]);
  });
  it('40 copies of one callback at the same time move the money once', async () => {
    const s = settle();
    const r = await Promise.all(Array.from({ length: 40 }, () => call('/wallet/win', { ...s, reqTraceId: randomUUID() })));
    expect(new Set(r.map((x) => JSON.stringify([x.code, x.data]))).size).toBe(1);
    expect(await bal()).toEqual([108.5, 50]);
  });
  it('30 different stakes at the same time never go below zero, and the log adds up', async () => {
    const r = await Promise.all(Array.from({ length: 30 }, () => call('/wallet/bet', { ...tx(), betAmount: '7.00' })));
    expect(r.filter((x) => x.code === 'C10000')).toHaveLength(14); expect(r.filter((x) => x.code === 'G30003')).toHaveLength(16);
    expect(await bal()).toEqual([2, 50]);
    const { rows } = await pool.query("SELECT SUM(credit - debit) AS net, bool_and(balance_after = balance_before - debit + credit) AS ok FROM ext_casino_transactions WHERE user_id = $1", [uid]);
    expect(rows[0]).toEqual({ net: -98, ok: true });
  });
  it('callbacks and a direct debit of the same account (as a sports bet does) do not lose money', async () => {
    const debit = async () => { const c = await pool.connect(); try { await c.query('BEGIN'); await c.query('SELECT balance FROM users WHERE id = $1 FOR UPDATE', [uid]); await c.query('UPDATE users SET balance = balance - 1 WHERE id = $1', [uid]); await c.query('COMMIT'); } finally { c.release(); } };
    await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? debit() : call('/wallet/win', settle({ betAmount: '1.00', winAmount: '3.00' })))));
    expect(await bal()).toEqual([110, 50]);
  });
  it('signature, merchant, clock and nonce are checked before anything else', async () => {
    const s = settle();
    expect(await call('/wallet/win', s, { key: 'wrong' })).toMatchObject({ http: 401, code: 'C10004' });
    expect(await call('/wallet/win', s, { tamper: ['18.50', '99.50'] })).toMatchObject({ http: 401, code: 'C10004' });
    expect(await call('/wallet/win', s, { merchant: 'M2' })).toMatchObject({ http: 401, code: 'C10004' });
    expect(await call('/wallet/win', s, { at: Date.now() - 6 * 60 * 1000 })).toMatchObject({ http: 401, code: 'C10003' });
    const n = randomUUID(); const at = Date.now();
    const q = { reqTraceId: 'r', playerId: pid, currencyCode: 'AL_ALL' };
    expect((await call('/wallet/balance', q, { nonce: n, at })).data).toEqual({ balance: '100.00' });
    expect(await call('/wallet/balance', q, { nonce: n, at })).toMatchObject({ http: 401, code: 'C10003' });
    const m = randomUUID(); const t = { ...tx(), betAmount: '10.00' };
    expect((await call('/wallet/bet', t, { nonce: m, at })).code).toBe('C10000');
    expect((await call('/wallet/bet', t, { nonce: m, at })).code).toBe('C10000'); // exact resend = retry
    expect(await call('/wallet/cancel', t, { nonce: m, at })).toMatchObject({ http: 401, code: 'C10003' }); // same signed body, other path
    expect(await bal()).toEqual([90, 50]);
  });
  it('closing the casino stops new stakes but not wins, retries or rollbacks', async () => {
    const t = tx(); const b = { ...t, betAmount: '10.00' }; await call('/wallet/bet', b);
    const s = settle(); await call('/wallet/win', s);
    await close(false);
    expect((await call('/wallet/bet', { ...tx(), betAmount: '1.00' })).code).toBe('G30001');
    expect((await call('/wallet/win', settle())).code).toBe('G30001');
    expect((await call('/wallet/win', s)).code).toBe('C10000');
    expect((await call('/wallet/win', settle({ ...t, transactionId: randomUUID(), type: 'win', winAmount: '2.00' }))).data.balance).toBe('100.50');
  });
  it('bad input is C10002 and leaves no trace on the balance; an unconfirmed free stake is refused', async () => {
    for (const o of [{ winAmount: 18.5 }, { winAmount: '-1' }, { winAmount: '1.005' }, { type: 'jackpot' }, { isEnd: 'true' }, { betId: '' }, { playerId: 'nobody' }, { isFree: true }]) expect((await call('/wallet/win', settle(o))).code).toBe('C10002');
    expect(await bal()).toEqual([100, 50]);
  });
  it('callbacks that are not confirmed, or all of them while AG is off, are closed', async () => {
    const keep = cfg;
    cfg = { ...keep, contract: { ...keep.contract, callbacks: ['win'] } };
    expect((await call('/wallet/bet', { ...tx(), betAmount: '1.00' })).http).toBe(404);
    cfg = { ...keep, ready: false };
    expect((await call('/wallet/win', settle())).http).toBe(404);
    cfg = keep; expect(await bal()).toEqual([100, 50]);
  });
  it('the callback log keeps no player id, amount or signature', async () => {
    await call('/wallet/win', settle()); await new Promise((r) => setTimeout(r, 100));
    const { rows } = await pool.query('SELECT * FROM ext_casino_callback_log ORDER BY id DESC LIMIT 5');
    expect(JSON.stringify(rows)).not.toContain(pid); expect(JSON.stringify(rows)).not.toContain('18.50');
  });
});
