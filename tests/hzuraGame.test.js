import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'node:http';
import express from 'express';
import { loadHzuraConfig, gameHostAllowed, frameSources } from '../server/extcasino/hzura/config.js';
import { sign, signatureMatches } from '../server/extcasino/hzura/sign.js';

const query = vi.fn();
vi.mock('../server/db.js', () => ({ default: { query: (...a) => query(...a), connect: vi.fn() }, pool: {} }));
const wallet = vi.hoisted(() => ({
  applyBet: vi.fn(), applySettle: vi.fn(), applyCancel: vi.fn(), readBalance: vi.fn(), userByPlayerId: vi.fn(),
  WalletError: class WalletError extends Error { constructor(reason, detail) { super(detail || reason); this.reason = reason; } },
}));
vi.mock('../server/extcasino/wallet.js', () => wallet);
vi.mock('../server/extcasino/hzura/access.js', () => ({ getHzuraAccess: async () => 'all' }));
vi.mock('../server/casinoAccess.js', () => ({ canOpenCasino: () => true, getCasinoAccess: async () => 'all', CASINO_MODES: ['off', 'super', 'all'] }));
const { createHzuraCallbackRouter } = await import('../server/extcasino/hzura/callbacks.js');
const { fetchCatalog } = await import('../server/extcasino/hzura/catalog.js');
const { hzuraCall } = await import('../server/extcasino/hzura/client.js');

const env = (over = {}) => ({ HZURA_ENABLED: '1', HZURA_API_KEY: 'key', HZURA_SIGNING_SECRET: 'secret', HZURA_GAME_HOSTS: 'play.example.net,.cdn.example.net', ...over });

describe('HZURA configuration', () => {
  it('is off and says what is missing without environment variables', () => {
    const c = loadHzuraConfig({});
    expect(c.ready).toBe(false); expect(c.canLaunch).toBe(false);
    expect(c.missing.join(' ')).toMatch(/HZURA_ENABLED=1.*HZURA_API_KEY/);
  });
  it('can read the catalogue with a key, and launch only with the signing secret and the game hosts', () => {
    const a = loadHzuraConfig({ HZURA_ENABLED: '1', HZURA_API_KEY: 'k' });
    expect(a.canSync).toBe(true); expect(a.canLaunch).toBe(false); expect(a.missingLaunch).toEqual(['HZURA_SIGNING_SECRET', 'HZURA_GAME_HOSTS']);
    const b = loadHzuraConfig(env());
    expect(b.canLaunch).toBe(true); expect(b.baseUrl).toBe('https://api.hzura.com');
  });
  it('allows only listed game hosts, and frames only those', () => {
    const c = loadHzuraConfig(env());
    expect(gameHostAllowed(c, 'play.example.net')).toBe(true);
    expect(gameHostAllowed(c, 'a.cdn.example.net')).toBe(true);
    expect(gameHostAllowed(c, 'evil.example.org')).toBe(false);
    expect(frameSources(c)).toEqual(['https://play.example.net', 'https://*.cdn.example.net']);
    expect(frameSources(loadHzuraConfig(env({ HZURA_FRAME_ANY: '1' })))).toEqual(['https:']);
  });
});

describe('HZURA signature', () => {
  it('is the hex HMAC-SHA256 of "timestamp.body"', () => {
    const s = sign('secret', '1700000000', Buffer.from('{"a":1}'));
    expect(s).toMatch(/^[0-9a-f]{64}$/);
    expect(signatureMatches(s, s)).toBe(true);
    expect(signatureMatches(s.slice(1), s)).toBe(false);
    expect(signatureMatches(undefined, s)).toBe(false);
  });
});

describe('HZURA catalogue', () => {
  it('reads every page and keeps one entry per game, with the cover and the provider', async () => {
    const cfg = loadHzuraConfig(env());
    const pages = [
      { data: Array.from({ length: 100 }, (_, i) => ({ id: `g${i}`, name: `Game ${i}`, provider_id: 'p1', provider_name: 'Provider One', category: 'SLOTS', images: [{ type: 'thumbnail', url: 'https://img.example.net/a.webp' }] })), pagination: { total_pages: 2 } },
      { data: [{ id: 'g0', name: 'Dup', provider_id: 'p1' }, { id: 'x', name: 'Live', provider_id: 'p2', provider_name: 'Provider Two', category: 'LIVECASINO', images: [{ type: 'a', url: 'http://insecure.example.net/a.png' }] }], pagination: { total_pages: 2 } },
    ];
    const seen = [];
    const out = await fetchCatalog({
      cfg, providers: async () => ({ data: [{ id: 'p1', name: 'Provider One', image: 'https://img.example.net/p1.png' }] }),
      games: async (q) => { seen.push(q); return pages[q.page - 1]; },
    });
    expect(seen.map((q) => q.page)).toEqual([1, 2]);
    expect(seen[0]).toMatchObject({ limit: 100, currency: 'eur' });
    expect(out.games).toHaveLength(101);
    expect(out.games.find((g) => g.code === 'g0')).toMatchObject({ vendor: 'p1', category: 'SLOTS', image: 'https://img.example.net/a.webp' });
    expect(out.games.find((g) => g.code === 'x').image).toBeNull(); // only https covers
    expect(out.vendors.map((v) => v.code).sort()).toEqual(['p1', 'p2']);
  });
  it('refuses an answer with no game list', async () => {
    await expect(fetchCatalog({ cfg: loadHzuraConfig(env()), providers: async () => ({ data: [] }), games: async () => ({}) })).rejects.toMatchObject({ kind: 'BAD_RESPONSE' });
  });
});

describe('HZURA client', () => {
  it('sends the key as a bearer token, follows no redirect and reports HZURA\'s error code', async () => {
    const cfg = loadHzuraConfig(env());
    let seen;
    const fetchImpl = async (url, init) => { seen = { url, init }; return { ok: false, status: 403, text: async () => JSON.stringify({ error: 'ip_not_allowed', message: 'no' }) }; };
    await expect(hzuraCall('GET', '/api/v1/casino/providers', { cfg, fetchImpl })).rejects.toMatchObject({ kind: 'BUSINESS', hzCode: 'ip_not_allowed', httpStatus: 403 });
    expect(seen.init.headers.Authorization).toBe('Bearer key');
    expect(seen.init.redirect).toBe('error');
  });
});

describe('HZURA wallet callbacks', () => {
  let server; let url; let cfg;
  beforeAll(async () => {
    cfg = loadHzuraConfig(env());
    const app = express();
    app.use('/api/hzura-wallet', createHzuraCallbackRouter({ getConfig: () => cfg, pool: { query: (...a) => query(...a) } }));
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    url = `http://127.0.0.1:${server.address().port}/api/hzura-wallet`;
  });
  afterAll(() => new Promise((r) => server.close(r)));
  beforeEach(() => {
    query.mockReset(); query.mockResolvedValue({ rows: [], rowCount: 0 });
    for (const f of [wallet.applyBet, wallet.applySettle, wallet.applyCancel, wallet.readBalance, wallet.userByPlayerId]) f.mockReset();
    wallet.userByPlayerId.mockResolvedValue({ id: 7, role: 'USER', is_active: true, account_currency: 'EUR' });
  });
  const post = (payload, { ts = String(Math.floor(Date.now() / 1000)), secret = 'secret', badSig = false } = {}) => {
    const body = JSON.stringify(payload);
    return fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-Hzura-Timestamp': ts, 'X-Hzura-Signature': badSig ? 'f'.repeat(64) : sign(secret, ts, Buffer.from(body)) } });
  };
  const debit = { operation: 'DEBIT', player_id: 'p1', currency: 'EUR', transaction_id: 't1', amount: '1.50', reason: 'BET', round_id: 'r1', game_id: 'g1' };

  it('is closed (404) without the signing secret', async () => {
    const saved = cfg; cfg = loadHzuraConfig(env({ HZURA_SIGNING_SECRET: '' }));
    expect((await post(debit)).status).toBe(404);
    cfg = saved;
  });
  it('refuses a bad signature and a stale timestamp', async () => {
    expect((await post(debit, { badSig: true })).status).toBe(401);
    expect((await post(debit, { ts: String(Math.floor(Date.now() / 1000) - 600) })).status).toBe(401);
    expect(wallet.applyBet).not.toHaveBeenCalled();
  });
  it('answers BALANCE with a numeric string without extra zeros', async () => {
    wallet.readBalance.mockResolvedValue('10.50');
    const res = await post({ operation: 'BALANCE', player_id: 'p1', currency: 'EUR' });
    expect(res.status).toBe(200); expect(await res.json()).toEqual({ balance: '10.5' });
  });
  it('takes a stake with the round as the bet, and echoes the transaction id', async () => {
    wallet.applyBet.mockResolvedValue({ merchantRef: 'm', balance: '8.50' });
    const res = await post(debit);
    expect(await res.json()).toEqual({ balance: '8.5', transaction_id: 't1' });
    expect(wallet.applyBet).toHaveBeenCalledWith(expect.objectContaining({ provider: 'hzura', betId: 'r1', transactionId: 't1', betAmount: '1.50', userId: 7, currency: 'EUR' }), expect.anything());
  });
  it('gives a second stake of the same round a bet of its own', async () => {
    wallet.applyBet.mockResolvedValue({ merchantRef: 'm', balance: '7.00' });
    query.mockImplementation(async (sql) => (/FROM ext_casino_bets/.test(sql) ? { rows: [{}], rowCount: 1 } : { rows: [], rowCount: 0 }));
    await post({ ...debit, transaction_id: 't2' });
    expect(wallet.applyBet).toHaveBeenCalledWith(expect.objectContaining({ betId: 'r1#t2' }), expect.anything());
  });
  it('refuses a DEBIT without credit as insufficient_balance (409)', async () => {
    wallet.applyBet.mockRejectedValue(new wallet.WalletError('INSUFFICIENT'));
    const res = await post(debit);
    expect(res.status).toBe(409); expect((await res.json()).error).toBe('insufficient_balance');
  });
  it('pays a CREDIT onto the round\'s bet, or as a bet of its own when there was no stake', async () => {
    wallet.applySettle.mockResolvedValue({ merchantRef: 'm', balance: '12.00' });
    query.mockImplementation(async (sql) => (/FROM ext_casino_bets/.test(sql) ? { rows: [{}], rowCount: 1 } : { rows: [], rowCount: 0 }));
    const credit = { operation: 'CREDIT', player_id: 'p1', currency: 'EUR', transaction_id: 'c1', amount: '4.00', reason: 'WIN', round_id: 'r1', game_id: 'g1', round_completed: true };
    expect((await (await post(credit)).json())).toEqual({ balance: '12', transaction_id: 'c1' });
    expect(wallet.applySettle).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'win', betId: 'r1', winAmount: '4.00', isEnd: true }), expect.anything());
    query.mockResolvedValue({ rows: [], rowCount: 0 });
    await post({ ...credit, transaction_id: 'c2', round_id: 'r9' });
    expect(wallet.applySettle).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'bet_win', betId: 'r9', betAmount: '0.00' }), expect.anything());
  });
  it('rolls back the stake of the referenced DEBIT', async () => {
    wallet.applyCancel.mockResolvedValue({ merchantRef: 'm', balance: '10.00' });
    query.mockImplementation(async (sql, args) => (/action = \$2/.test(sql) && args[2] === 't1' ? { rows: [{ bet_id: 'r1' }], rowCount: 1 } : { rows: [], rowCount: 0 }));
    const res = await post({ operation: 'ROLLBACK', player_id: 'p1', currency: 'EUR', transaction_id: 'rb1', reference_transaction_id: 't1', reason: 'REFUND', round_id: 'r1' });
    expect(await res.json()).toEqual({ balance: '10', transaction_id: 'rb1' });
    expect(wallet.applyCancel).toHaveBeenCalledWith(expect.objectContaining({ betId: 'r1', transactionId: 'rb1' }), expect.anything());
  });
  it('answers a ROLLBACK of an already paid round with the current balance and moves nothing', async () => {
    wallet.applyCancel.mockRejectedValue(new wallet.WalletError('BET_ALREADY_PAID'));
    wallet.readBalance.mockResolvedValue('3.00');
    const res = await post({ operation: 'ROLLBACK', player_id: 'p1', currency: 'EUR', transaction_id: 'rb2', reference_transaction_id: 't9', round_id: 'r1' });
    expect(res.status).toBe(200); expect((await res.json()).balance).toBe('3');
  });
  it('refuses another currency, an unknown operation and an unknown player', async () => {
    expect((await post({ ...debit, currency: 'USD' })).status).toBe(400);
    expect((await post({ ...debit, operation: 'TRANSFER' })).status).toBe(400);
    wallet.userByPlayerId.mockResolvedValue(null);
    const res = await post({ operation: 'BALANCE', player_id: 'nobody', currency: 'EUR' });
    expect(res.status).toBe(404); expect((await res.json()).error).toBe('player_not_found');
  });
});
