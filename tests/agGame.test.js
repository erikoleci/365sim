import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { loadAgConfig, parseContract, gameHostAllowed, frameSources, walletCurrencyFor } from '../server/extcasino/ag/config.js';
import { sign, signatureMatches, formatTimestamp, parseTimestamp } from '../server/extcasino/ag/sign.js';

vi.mock('../server/db.js', () => ({ default: { query: vi.fn(), connect: vi.fn() }, pool: {} }));
const { agPost, createGameUrl, queryGameRecords } = await import('../server/extcasino/ag/client.js');
const { fetchCatalog } = await import('../server/extcasino/ag/catalog.js');
const { parseAmount } = await import('../server/extcasino/wallet.js');

const CONTRACT = {
  timestampFormat: 'ms', callbacks: ['balance', 'bet', 'win', 'cancel'], currencies: { ALL: 'AL_ALL', EUR: 'DE_EUR' }, gamesPageSize: 2,
  providers: { list: 'data', code: '.', name: '.' }, games: { list: 'data.rows', code: 'gameCode', name: 'n', provider: 'p', image: 'img' },
};
const env = (over = {}) => ({ AG_ENABLED: '1', AG_BASE_URL: 'https://ag.example', AG_MERCHANT_CODE: 'M1', AG_SECRET_KEY: 'secret', AG_CONTENT_PROCESSING_TYPE: 'x', AG_GAME_HOSTS: 'play.example.net,.cdn.example.net', AG_CONTRACT: JSON.stringify(CONTRACT), ...over });

describe('AG configuration', () => {
  it('is off, and says everything that is missing, without environment variables', () => {
    const c = loadAgConfig({});
    expect(c.ready).toBe(false); expect(c.canSync).toBe(false); expect(c.canLaunch).toBe(false);
    expect(c.missing.join(' ')).toMatch(/AG_ENABLED=1.*AG_BASE_URL.*AG_MERCHANT_CODE.*AG_SECRET_KEY.*AG_CONTENT_PROCESSING_TYPE.*timestampFormat/);
    expect(c.contract.callbacks).toEqual(['win']);
    expect(frameSources(c)).toEqual([]);
  });
  it('is complete with every value; a plain http address is refused', () => {
    expect(loadAgConfig(env())).toMatchObject({ ready: true, canSync: true, canLaunch: true });
    expect(loadAgConfig(env({ AG_BASE_URL: 'http://ag.example' })).ready).toBe(false);
    expect(loadAgConfig(env({ AG_BASE_URL: 'http://127.0.0.1:9', NODE_ENV: 'production' })).ready).toBe(false);
  });
  it('a broken AG_CONTRACT closes the integration instead of falling back', () => {
    for (const bad of ['{', '[]', '{"nope":1}', '{"timestampFormat":"x"}', '{"callbacks":["deposit"]}', '{"currencies":{"USD":"US_USD"}}', '{"currencies":{"ALL":"X","EUR":"X"}}']) {
      expect(parseContract(bad).error).toBeTruthy();
      expect(loadAgConfig(env({ AG_CONTRACT: bad })).ready).toBe(false);
    }
  });
  it('only opens games from the listed hosts', () => {
    const c = loadAgConfig(env());
    expect(gameHostAllowed(c, 'play.example.net')).toBe(true);
    expect(gameHostAllowed(c, 'a.cdn.example.net')).toBe(true);
    for (const h of ['evilplay.example.net', 'play.example.net.evil.com', 'xcdn.example.net']) expect(gameHostAllowed(c, h)).toBe(false);
    expect(frameSources(c)).toEqual(['https://play.example.net', 'https://*.cdn.example.net']);
    expect(walletCurrencyFor(c, 'DE_EUR')).toBe('EUR'); expect(walletCurrencyFor(c, 'EUR')).toBe(null);
  });
});

describe('data taken from the public AG repository', () => {
  it('has all 13 providers, 1459 games and 165 region / currency codes, the lek and euro ones included', async () => {
    const { readFileSync } = await import('node:fs');
    const read = (f) => JSON.parse(readFileSync(new URL(`../server/extcasino/ag/${f}`, import.meta.url), 'utf8'));
    const cat = read('publicCatalog.json').providers; const cov = read('publicCoverage.json').entries.map((c) => c.code);
    expect(cat).toHaveLength(13);
    expect(cat.flatMap((p) => p.games)).toHaveLength(1459);
    expect(cat.flatMap((p) => p.games).every(([name]) => typeof name === 'string' && name)).toBe(true);
    expect(new Set(cov).size).toBe(165); expect(cov).toEqual(expect.arrayContaining(['AL_ALL', 'DE_EUR']));
  });
});

describe('AG signature', () => {
  it('follows the documented formula merchantCode + timestamp + nonce + HmacSHA256 + body', () => {
    const o = { merchantCode: 'M1', timestamp: '1', nonce: 'n', body: '{"a":"ë"}', secretKey: 'k' };
    const expected = createHmac('sha256', 'k').update('M11nHmacSHA256{"a":"ë"}', 'utf8').digest('hex');
    expect(sign(o)).toBe(expected);
    expect(sign({ ...o, body: Buffer.from(o.body) })).toBe(expected);
    expect(signatureMatches(expected.toUpperCase(), expected)).toBe(true);
    for (const bad of [undefined, '', 'zz', expected.slice(2), `${expected}00`, sign({ ...o, nonce: 'm' })]) expect(signatureMatches(bad, expected)).toBe(false);
  });
  it('timestamps: only the agreed format is read', () => {
    const now = 1798453475816;
    for (const f of ['ms', 's', 'iso']) expect(Math.abs(parseTimestamp(f, formatTimestamp(f, now)) - now)).toBeLessThan(1000);
    expect(parseTimestamp('ms', '1798453475')).toBe(null); expect(parseTimestamp('s', '1798453475816')).toBe(null); expect(parseTimestamp('iso', '1')).toBe(null);
  });
});

describe('amounts', () => {
  it('keeps text, never floats; more than 2 decimals or anything odd is refused', () => {
    expect(['10', '10.5', '0.10', '10.5000'].map(parseAmount)).toEqual(['10.00', '10.50', '0.10', '10.50']);
    for (const bad of [10, '-1', '1e3', '', ' 1', '1.', '1.005', '1,5', 'NaN', null, '1234567890123']) expect(() => parseAmount(bad)).toThrow();
  });
});

// A local HTTP server standing in for AG: checks what we SEND. Its answers are test data, not AG's.
describe('AG client over HTTP', () => {
  let server; let cfg; const seen = []; let answer;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let body = ''; req.on('data', (d) => { body += d; }).on('end', () => { seen.push({ url: req.url, h: req.headers, body, method: req.method }); const a = answer(req.url, JSON.parse(body)); if (a === null) return; res.writeHead(a.status || 200, a.headers || {}); res.end(typeof a.body === 'string' ? a.body : JSON.stringify(a.body)); });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    cfg = loadAgConfig(env({ AG_BASE_URL: `http://127.0.0.1:${server.address().port}`, AG_TIMEOUT_MS: '300', AG_RETURN_URL: 'https://site.example/ag-return.html' }));
  });
  afterAll(() => { server.closeAllConnections(); server.close(); });
  const ok = (data) => ({ body: { code: 'C10000', msg: 'ok', success: true, data } });

  it('sends the five documented headers, a valid signature and the documented launch fields', async () => {
    answer = () => ok({ gameUrl: 'https://play.example.net/s/1' });
    await createGameUrl({ gameCode: 'g1', playerId: 'p1', currencyCode: 'AL_ALL', terminalType: 'PC', ipAddress: '192.0.2.1' }, { cfg });
    const r = seen.at(-1);
    expect(r).toMatchObject({ url: '/game/v5/game/url', method: 'POST' });
    expect(r.h['x-sign']).toBe(sign({ merchantCode: 'M1', timestamp: r.h['x-timestamp'], nonce: r.h['x-nonce'], body: r.body, secretKey: 'secret' }));
    expect(r.h['x-merchant-code']).toBe('M1'); expect(r.h['x-content-processing-type']).toBe('x');
    expect(Object.keys(JSON.parse(r.body))).toEqual(['reqTraceId', 'gameCode', 'playerId', 'currencyCode', 'language', 'terminalType', 'returnUrl', 'ipAddress']);
    expect(r.body).not.toContain('secret');
  });
  it('game records use the documented paging and range fields', async () => {
    answer = () => ok({ gameRecordList: [] });
    await queryGameRecords({ startTime: 'a', endTime: 'b' }, { cfg });
    expect(JSON.parse(seen.at(-1).body)).toMatchObject({ pageNum: 1, pageSize: 50, reqData: { startTime: 'a', endTime: 'b' }, sort: 'DESC' });
  });
  it('separates business errors, broken answers, redirects and timeouts, and never retries', async () => {
    const kinds = async (a) => { answer = a; const n = seen.length; const e = await agPost('/x', {}, { cfg }).then(() => null, (x) => x); return [e?.kind, e?.agCode, seen.length - n]; };
    expect(await kinds(() => ({ body: { code: 'C10004', msg: 'Signature error', success: false } }))).toEqual(['BUSINESS', 'C10004', 1]);
    expect(await kinds(() => ({ status: 502, body: '<html>' }))).toEqual(['BAD_RESPONSE', null, 1]);
    expect(await kinds(() => ({ status: 302, headers: { location: '/y' }, body: '' }))).toEqual(['TRANSPORT', null, 1]);
    expect(await kinds(() => null)).toEqual(['TRANSPORT', null, 1]);
  });
  it('refuses to call anything while not configured', async () => {
    const n = seen.length;
    await expect(agPost('/x', {}, { cfg: loadAgConfig({}) })).rejects.toMatchObject({ kind: 'CONFIG' });
    expect(seen.length).toBe(n);
  });
  it('reads every catalogue page; drops non-https pictures; an unexpected shape is an error, not an empty casino', async () => {
    const all = [1, 2, 3].map((i) => ({ gameCode: `g${i}`, n: `Game ${i}`, p: 'V', img: i === 1 ? 'https://i.example/1.png' : 'javascript:alert(1)' }));
    answer = (url, b) => (url.endsWith('providers') ? ok(['V']) : ok({ rows: all.slice((b.pageNum - 1) * b.pageSize, b.pageNum * b.pageSize) }));
    const c = await fetchCatalog({ cfg });
    expect(c.games.map((g) => [g.code, g.image])).toEqual([['g1', 'https://i.example/1.png'], ['g2', null], ['g3', null]]);
    answer = (url) => (url.endsWith('providers') ? ok(['V']) : ok({ rows: all.slice(0, 2) })); // ignores paging
    await expect(fetchCatalog({ cfg })).rejects.toThrow(/page repeated/);
    answer = () => ok({ other: [] });
    await expect(fetchCatalog({ cfg })).rejects.toMatchObject({ kind: 'BAD_RESPONSE' });
  });
});

describe('AG catalogue by category (V5)', () => {
  it('reads the categories, then the games of each category page by page', async () => {
    const contract = { timestampFormat: 'ms', callbacks: ['balance', 'player', 'win'], currencies: { EUR: 'DE_EUR' }, categoryPaging: true,
      categories: { list: 'data.categoryDataList', code: 'categoryCode', name: 'categoryName' },
      games: { list: 'data.gameItemList', code: 'gameCode', name: 'gameName', status: 'status' } };
    const cfg = loadAgConfig(env({ AG_CONTRACT: JSON.stringify(contract) }));
    expect(cfg.missingCatalog).toEqual([]);
    const pages = { HOT_PG: [[{ gameCode: 'A', gameName: 'A', status: 1 }, { gameCode: 'B', gameName: 'B', status: 0 }], [{ gameCode: 'C', gameName: 'C', status: 1 }]], NEW_PG: [[{ gameCode: 'D', gameName: 'D', status: 1 }]] };
    const sizes = { HOT_PG: 3, NEW_PG: 1 };
    const post = async (url, b) => (url.endsWith('categories')
      ? { json: { data: { categoryDataList: [{ categoryCode: 'HOT_PG', categoryName: 'Hot PG' }, { categoryCode: 'NEW_PG', categoryName: 'New PG' }] } } }
      : { json: { data: { gameItemList: pages[b.categoryCode][b.pageIndex - 1] || [], totalSize: sizes[b.categoryCode] } } });
    const out = await fetchCatalog({ cfg, post });
    expect(out.games.map((g) => g.code)).toEqual(['A', 'C', 'D']);
    expect(out.games[0]).toMatchObject({ vendor: 'HOT_PG', category: 'Hot PG' });
    expect(out.vendors.map((v) => v.code)).toEqual(['HOT_PG', 'NEW_PG']);
  });
});

describe('AG game covers', () => {
  it('gives a cover only to games that AG supplied one for', async () => {
    const { imageFor } = await import('../server/extcasino/ag/catalog.js');
    expect(imageFor('AG_HOT_PG', '126')).toBe('/ag-img/AG_HOT_PG/126.webp');
    expect(imageFor('AG_HOT_PG', 'no-such-game')).toBeNull();
    expect(imageFor('NOPE', '126')).toBeNull();
  });
});
