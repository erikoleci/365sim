import { describe, it, expect, vi, beforeEach } from 'vitest';
import http from 'node:http';
import { createHash, createHmac } from 'node:crypto';

vi.mock('../server/db.js', () => ({ default: { query: vi.fn(), connect: vi.fn() }, pool: {} }));
const wallet = {
  applyBet: vi.fn(), applySettle: vi.fn(), readBalance: vi.fn(), userByPlayerId: vi.fn(),
  WalletError: class WalletError extends Error { constructor(reason) { super(reason); this.reason = reason; } },
};
vi.mock('../server/extcasino/wallet.js', () => wallet);
const { createSoftaggCallbackRouter, signatureOk } = await import('../server/softagg/callbacks.js');
const { softaggConfig } = await import('../server/softagg/config.js');
const express = (await import('express')).default;

const SALT = 'saltsalt';
const env = (o = {}) => ({ SOFTAGG_ENABLED: '1', SOFTAGG_API_LOGIN: 'l', SOFTAGG_API_PASSWORD: 'p', SOFTAGG_SALT_KEY: SALT, SOFTAGG_WALLET: '1', ...o });
const NOW = 1_800_000_000_000;

async function call(params, { e = env(), headers = {}, sign = true } = {}) {
  const app = express();
  app.use('/w', createSoftaggCallbackRouter({ getConfig: () => softaggConfig(e), env: e, now: () => NOW }));
  const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const ts = String(Math.floor(NOW / 1000));
  const q = { username: 'pid1', currency: 'EUR', action: 'balance', timestamp: ts, ...params };
  if (sign && !q.key) q.key = createHash('md5').update(q.timestamp + SALT).digest('hex');
  const qs = new URLSearchParams(q).toString();
  const res = await fetch(`http://127.0.0.1:${server.address().port}/w?${qs}`, { headers });
  const body = await res.json(); server.close();
  return { status: res.status, body };
}

beforeEach(() => {
  Object.values(wallet).forEach((f) => f.mockReset?.());
  wallet.userByPlayerId.mockResolvedValue({ id: 'u1', role: 'SUPER_ADMIN' });
  wallet.readBalance.mockResolvedValue('12.50');
});

describe('SoftAggregator wallet callbacks', () => {
  it('balance in cents; always HTTP 200', async () => {
    expect(await call({})).toEqual({ status: 200, body: { error: 0, balance: 1250 } });
  });
  it('refuses a bad key, an old timestamp, and everything while SOFTAGG_WALLET is not 1', async () => {
    expect((await call({ key: 'x'.repeat(32) })).body).toEqual({ error: 2, balance: 0 });
    expect((await call({ timestamp: String(Math.floor(NOW / 1000) - 60) })).body).toEqual({ error: 2, balance: 0 });
    expect((await call({}, { e: env({ SOFTAGG_WALLET: '0' }) })).body).toEqual({ error: 2, balance: 0 });
    expect(wallet.readBalance).not.toHaveBeenCalled();
  });
  it('checks the HMAC header when one is sent', async () => {
    const ts = String(Math.floor(NOW / 1000));
    const key = createHash('md5').update(ts + SALT).digest('hex');
    const p = { action: 'balance', currency: 'EUR', key, timestamp: ts, username: 'pid1' };
    const good = createHmac('sha256', SALT).update(Object.keys(p).sort().map((k) => `${k}=${p[k]}`).join('&')).digest('hex');
    expect((await call({}, { headers: { 'x-signature': good } })).body.error).toBe(0);
    expect((await call({}, { headers: { 'x-signature': 'a'.repeat(64) } })).body.error).toBe(2);
  });
  it('only a super admin plays while the test lasts, everybody once SOFTAGG_WALLET_ROLES=all', async () => {
    wallet.userByPlayerId.mockResolvedValue({ id: 'u2', role: 'USER' });
    expect((await call({})).body).toEqual({ error: 2, balance: 0 });
    expect((await call({}, { e: env({ SOFTAGG_WALLET_ROLES: 'all' }) })).body.error).toBe(0);
  });
  it('debit takes the stake through the shared wallet, keyed by call_id', async () => {
    wallet.applyBet.mockResolvedValue({ balance: '11.50' });
    const r = await call({ action: 'debit', amount: '100', call_id: 'c1', round_id: 'r1', game_id: 'g1' });
    expect(r.body).toEqual({ error: 0, balance: 1150 });
    expect(wallet.applyBet).toHaveBeenCalledWith(expect.objectContaining({ provider: 'softagg', transactionId: 'c1', betId: 'c1', betAmount: '1.00', currency: 'EUR', userId: 'u1' }), expect.anything());
  });
  it('debit: insufficient credit is error 1 with the balance; a bet over the limit is error 1 and never reaches the wallet', async () => {
    wallet.applyBet.mockRejectedValue(new wallet.WalletError('INSUFFICIENT'));
    expect((await call({ action: 'debit', amount: '100', call_id: 'c2' })).body).toEqual({ error: 1, balance: 1250 });
    wallet.applyBet.mockClear();
    expect((await call({ action: 'debit', amount: '2001', call_id: 'c3' })).body).toEqual({ error: 1, balance: 1250 });
    expect(wallet.applyBet).not.toHaveBeenCalled();
  });
  it('minimum bet 0.50 EUR / 50 ALL, maximum 20 EUR / 2000 ALL; a free spin (debit 0) passes', async () => {
    wallet.applyBet.mockResolvedValue({ balance: '12.00' });
    expect((await call({ action: 'debit', amount: '49', call_id: 'm1' })).body.error).toBe(1);
    expect(wallet.applyBet).not.toHaveBeenCalled();
    expect((await call({ action: 'debit', amount: '50', call_id: 'm2' })).body.error).toBe(0);
    expect((await call({ action: 'debit', amount: '0', call_id: 'm3' })).body.error).toBe(0);
    wallet.applyBet.mockClear();
    expect((await call({ action: 'debit', amount: '4999', call_id: 'm4', currency: 'ALL' })).body.error).toBe(1); // 49.99 L
    expect((await call({ action: 'debit', amount: '5000', call_id: 'm5', currency: 'ALL' })).body.error).toBe(0); // 50 L
    expect((await call({ action: 'debit', amount: '200000', call_id: 'm6', currency: 'ALL' })).body.error).toBe(0); // 2000 L
    expect((await call({ action: 'debit', amount: '200001', call_id: 'm7', currency: 'ALL' })).body.error).toBe(1);
    expect((await call({ action: 'debit', amount: '2001', call_id: 'm8' })).body.error).toBe(1); // 20.01 EUR
  });
  it('credit pays a win, also with no earlier debit', async () => {
    wallet.applySettle.mockResolvedValue({ balance: '15.05' });
    const r = await call({ action: 'credit', amount: '255', call_id: 'c4', round_id: 'r4' });
    expect(r.body).toEqual({ error: 0, balance: 1505 });
    expect(wallet.applySettle).toHaveBeenCalledWith(expect.objectContaining({ transactionId: 'c4', betId: 'c-c4', type: 'bet_win', betAmount: '0.00', winAmount: '2.55' }), expect.anything());
  });
  it('a reversal of a win (rb=1 on a debit) is not applied by guess', async () => {
    const r = await call({ action: 'debit', amount: '500', call_id: 'c5', rb: '1' });
    expect(r.body).toEqual({ error: 1, balance: 1250 });
    expect(wallet.applyBet).not.toHaveBeenCalled();
  });
  it('rejects malformed amounts and unknown currencies', async () => {
    expect((await call({ action: 'debit', amount: '-5', call_id: 'c6' })).body.error).toBe(2);
    expect((await call({ action: 'debit', amount: '1.5', call_id: 'c7' })).body.error).toBe(2);
    expect((await call({ currency: 'USD' })).body.error).toBe(2);
  });
  it('signatureOk: key is md5(timestamp+salt), ms timestamps accepted', () => {
    const cfg = softaggConfig(env());
    const ms = String(NOW);
    expect(signatureOk({ timestamp: ms, key: createHash('md5').update(ms + SALT).digest('hex') }, {}, cfg, NOW)).toBe(true);
  });
});
