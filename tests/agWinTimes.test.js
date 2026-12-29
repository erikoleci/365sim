import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'node:http';
import express from 'express';
import { randomUUID } from 'node:crypto';
import { loadAgConfig } from '../server/extcasino/ag/config.js';
import { sign } from '../server/extcasino/ag/sign.js';

const query = vi.fn();
vi.mock('../server/db.js', () => ({ default: { query: (...a) => query(...a), connect: vi.fn() }, pool: {} }));
const wallet = vi.hoisted(() => ({
  applyBet: vi.fn(), applySettle: vi.fn(), applyCancel: vi.fn(), readBalance: vi.fn(), userByPlayerId: vi.fn(),
  WalletError: class WalletError extends Error { constructor(reason, detail) { super(detail || reason); this.reason = reason; } },
}));
vi.mock('../server/extcasino/wallet.js', () => wallet);
vi.mock('../server/extcasino/ag/access.js', () => ({ getAgAccess: async () => 'all' }));
vi.mock('../server/casinoAccess.js', () => ({ canOpenCasino: () => true, getCasinoAccess: async () => 'all', CASINO_MODES: ['off', 'super', 'all'] }));
const { createAgCallbackRouter } = await import('../server/extcasino/ag/callbacks.js');

// AG's own documentation example sends betTime / settledTime as NUMBERS (1703498999000): that must be accepted.
describe('AG /wallet/win with numeric times', () => {
  let server; let url; let cfg;
  beforeAll(async () => {
    cfg = loadAgConfig({ AG_ENABLED: '1', AG_BASE_URL: 'https://ag.example', AG_MERCHANT_CODE: 'M1', AG_SECRET_KEY: 'secret', AG_CONTENT_PROCESSING_TYPE: 'HmacSHA256',
      AG_CONTRACT: JSON.stringify({ timestampFormat: 'ms', callbacks: ['balance', 'player', 'win'], currencies: { EUR: 'DE_EUR' } }) });
    const app = express();
    app.use('/api/ag-wallet', createAgCallbackRouter({ getConfig: () => cfg, pool: { query: (...a) => query(...a) } }));
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    url = `http://127.0.0.1:${server.address().port}/api/ag-wallet/wallet/win`;
  });
  afterAll(() => new Promise((r) => server.close(r)));
  beforeEach(() => {
    query.mockReset(); query.mockResolvedValue({ rows: [], rowCount: 1 });
    wallet.applySettle.mockReset(); wallet.userByPlayerId.mockReset();
    wallet.userByPlayerId.mockResolvedValue({ id: 7, role: 'USER', is_active: true, account_currency: 'EUR' });
    wallet.applySettle.mockResolvedValue({ merchantRef: 'm1', balance: '12.50' });
  });
  const post = (payload) => {
    const body = JSON.stringify(payload); const ts = String(Date.now()); const nonce = randomUUID().replace(/-/g, '');
    return fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-MERCHANT-CODE': 'M1', 'X-TIMESTAMP': ts, 'X-NONCE': nonce, 'X-CONTENT-PROCESSING-TYPE': 'HmacSHA256', 'X-SIGN': sign({ merchantCode: 'M1', timestamp: ts, nonce, body: Buffer.from(body), secretKey: 'secret' }) } });
  };
  const win = { reqTraceId: 'T', playerId: 'P1', currencyCode: 'DE_EUR', gameCode: 'G1', roundId: 'R1', transactionId: 'TX1', betId: 'B1', betAmount: '1.00', winAmount: '2.00', isFree: false, isEnd: true, type: 'bet_win' };

  it('accepts times as numbers, as in the AG example', async () => {
    const res = await post({ ...win, betTime: 1703498999000, settledTime: 1703499000000 });
    const j = await res.json();
    expect(j.code).toBe('C10000');
    expect(wallet.applySettle).toHaveBeenCalledTimes(1);
  });
  it('still accepts times as text', async () => {
    expect((await (await post({ ...win, betTime: '1703498999000', settledTime: '1703499000000' })).json()).code).toBe('C10000');
  });
  it('accepts isFree / isEnd missing, as text or as 0/1', async () => {
    const { isFree, isEnd, ...rest } = win;
    expect((await (await post({ ...rest, betTime: 1, settledTime: 2 })).json()).code).toBe('C10000');
    expect((await (await post({ ...rest, isFree: 'false', isEnd: 1, betTime: 1, settledTime: 2 })).json()).code).toBe('C10000');
    expect((await (await post({ ...rest, isFree: 'maybe', betTime: 1, settledTime: 2 })).json()).code).toBe('C10002');
  });
  it('refuses a missing time', async () => {
    expect((await (await post({ ...win, betTime: 1703498999000 })).json()).code).toBe('C10002');
    expect(wallet.applySettle).not.toHaveBeenCalled();
  });
});
