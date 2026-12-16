import { describe, it, expect, vi } from 'vitest';
vi.mock('../server/db.js', () => ({ pool: { query: async () => ({ rows: [] }) }, default: { query: async () => ({ rows: [] }) } }));
const { Scores365Client, parseRetryAfter, backoffMs } = await import('../server/providers/365scores/client.js');
const { ENDPOINTS, ENDPOINT_BY_KEY, buildQuery, queryString, Scores365ParamError } = await import('../server/providers/365scores/endpoints.js');
const { TtlCache } = await import('../server/providers/365scores/cache.js');

const TOKEN = 'apify_api_SECRETtoken123';
const env = (o = {}) => ({ APIFY_365SCORES_TOKEN: TOKEN, SCORES365_RETRY_BASE_MS: '100', ...o });
const json = (body, status = 200, headers = {}) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (h) => headers[h.toLowerCase()] ?? null },
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});
function mk(responses, o = {}) {
  const calls = [];
  let t = o.start ?? Date.parse('2026-12-16T10:00:00Z');
  const queue = [...responses];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const r = queue.length > 1 ? queue.shift() : queue[0];
    if (r instanceof Error) throw r;
    return typeof r === 'function' ? r(url, init) : r;
  };
  const sleeps = [];
  const client = new Scores365Client({ fetchImpl, env: env(o.env), now: () => t, sleep: async (ms) => { sleeps.push(ms); t += ms; }, rand: () => 0.5 });
  return { client, calls, sleeps, advance: (ms) => { t += ms; } };
}

describe('365Scores endpoint table', () => {
  it('covers every documented endpoint (32) under /v1', () => {
    const paths = ENDPOINTS.map((e) => e.path).sort();
    expect(paths).toEqual([
      '/v1/competition/details', '/v1/competition/fixtures', '/v1/competition/history', '/v1/competition/list', '/v1/competition/news', '/v1/competition/results',
      '/v1/competition/standings', '/v1/competition/stats', '/v1/competition/transfers', '/v1/countries', '/v1/languages', '/v1/match/details', '/v1/match/h2h',
      '/v1/match/lineups', '/v1/match/list', '/v1/match/news', '/v1/match/stats', '/v1/match/trends', '/v1/player/details', '/v1/player/matches', '/v1/player/stats',
      '/v1/sports', '/v1/team/bracket', '/v1/team/details', '/v1/team/fixtures', '/v1/team/news', '/v1/team/results', '/v1/team/squad', '/v1/team/standings',
      '/v1/team/stats', '/v1/team/transfers', '/v1/timezones',
    ]);
    expect(ENDPOINTS.filter((e) => !e.paramsVerified).map((e) => e.key)).toEqual(['player.stats']);
    expect(ENDPOINT_BY_KEY.get('general.timezones').params).toEqual([]);
    for (const e of ENDPOINTS.filter((x) => !['general.timezones', 'general.languages'].includes(x.key))) {
      expect(e.params.filter((p) => p.required).map((p) => p.name)).toEqual(expect.arrayContaining(['langId', 'timezone']));
    }
  });
  it('validates and normalises parameters before any request', () => {
    const ep = ENDPOINT_BY_KEY.get('match.list');
    expect(buildQuery(ep, { date: '2026-06-18', sportId: '1' }, { langId: 1, timezone: 'Europe/Berlin' })).toEqual({ date: '2026-06-18', sportId: 1, langId: 1, timezone: 'Europe/Berlin' });
    expect(() => buildQuery(ep, { sportId: 1 }, { langId: 1, timezone: 'Europe/Berlin' })).toThrow(/missing required parameter "date"/);
    expect(() => buildQuery(ep, { date: '18-06-2026', sportId: 1 }, { langId: 1, timezone: 'UTC' })).toThrow(Scores365ParamError);
    expect(() => buildQuery(ENDPOINT_BY_KEY.get('match.details'), { matchId: 'abc' }, { langId: 1, timezone: 'UTC' })).toThrow(/integer/);
    expect(() => buildQuery(ENDPOINT_BY_KEY.get('match.details'), { matchId: 1, evil: 'x' }, { langId: 1, timezone: 'UTC' })).toThrow(/unknown parameter/);
    expect(() => buildQuery(ENDPOINT_BY_KEY.get('match.details'), { matchId: 1, timezone: 'Europe/Berlin; DROP' }, { langId: 1 })).toThrow(/timezone/);
    expect(buildQuery(ENDPOINT_BY_KEY.get('competition.standings'), { competitionId: 7 }, { langId: 1, timezone: 'UTC' })).toEqual({ competitionId: 7, langId: 1, timezone: 'UTC' });
    expect(queryString({ b: 2, a: 'x y' })).toBe('a=x%20y&b=2');
  });
});

describe('365Scores HTTP client', () => {
  it('authenticates with a Bearer header and never puts the token in the URL', async () => {
    const { client, calls } = mk([json({ languages: [] })]);
    await client.call('general.languages');
    expect(calls[0].url).toBe('https://superapis--365scores.apify.actor/v1/languages');
    expect(calls[0].init.headers.Authorization).toBe('Bearer ' + TOKEN);
    expect(calls[0].url).not.toContain(TOKEN);
  });
  it('refuses to call without a token', async () => {
    const { client, calls } = mk([json({})], { env: { APIFY_365SCORES_TOKEN: '' } });
    await expect(client.call('general.sports')).rejects.toMatchObject({ code: 'NO_TOKEN' });
    expect(calls).toHaveLength(0);
  });
  it('retries temporary failures with backoff and then succeeds', async () => {
    const { client, calls, sleeps } = mk([json('busy', 503), new TypeError('fetch failed'), json({ sports: [1] })]);
    const r = await client.call('general.sports');
    expect(r.data).toEqual({ sports: [1] });
    expect(calls).toHaveLength(3);
    expect(sleeps.length).toBeGreaterThanOrEqual(2);
    expect(client.snapshot().retries).toBe(2);
  });
  it('honours Retry-After on 429', async () => {
    const { client, sleeps } = mk([json('slow down', 429, { 'retry-after': '7' }), json({ ok: 1 })]);
    await client.call('general.sports');
    expect(sleeps).toContain(7000);
    expect(client.snapshot().rateLimited).toBe(1);
    expect(client.snapshot().lastRateLimit).toMatchObject({ 'retry-after': '7' });
  });
  it('does not retry client errors and reports auth failures', async () => {
    const bad = mk([json({ error: 'bad' }, 400)]);
    await expect(bad.client.call('general.sports')).rejects.toMatchObject({ status: 400, code: 'BAD_REQUEST' });
    expect(bad.calls).toHaveLength(1);
    const auth = mk([json({ error: 'nope' }, 401)]);
    await expect(auth.client.call('general.sports')).rejects.toMatchObject({ code: 'AUTH' });
    expect(auth.calls).toHaveLength(1);
  });
  it('scrubs the token from error texts', async () => {
    const { client } = mk([json('invalid token ' + TOKEN, 401)]);
    const err = await client.call('general.sports').catch((e) => e);
    expect(err.message).not.toContain(TOKEN);
    expect(JSON.stringify(client.snapshot())).not.toContain(TOKEN);
    expect(JSON.stringify(client.recentResponses())).not.toContain(TOKEN);
  });
  it('treats invalid JSON as retryable and gives up after maxRetries', async () => {
    const { client, calls } = mk([json('<html>oops</html>')], { env: { SCORES365_MAX_RETRIES: '2' } });
    await expect(client.call('general.sports')).rejects.toMatchObject({ code: 'INVALID_JSON' });
    expect(calls).toHaveLength(3);
  });
  it('rejects a non-object JSON answer', async () => {
    const { client } = mk([json('42')]);
    await expect(client.call('general.sports')).rejects.toMatchObject({ code: 'INVALID_SHAPE' });
  });
  it('times out a hanging request', async () => {
    const hang = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'TimeoutError' }))));
    const { client } = mk([hang], { env: { SCORES365_TIMEOUT_MS: '3000', SCORES365_MAX_RETRIES: '0' } });
    await expect(client.call('general.sports')).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(client.snapshot().timeouts).toBe(1);
  }, 10000);
  it('serves repeated calls from the cache and shares concurrent identical calls', async () => {
    const { client, calls } = mk([json({ games: [] })]);
    const [a, b] = await Promise.all([client.call('match.details', { matchId: 5 }), client.call('match.details', { matchId: 5 })]);
    expect(calls).toHaveLength(1);
    expect(a.data).toEqual(b.data);
    const c = await client.call('match.details', { matchId: 5 });
    expect(c.meta.cached).toBe(true);
    expect(calls).toHaveLength(1);
    await client.call('match.details', { matchId: 5 }, { bypassCache: true });
    expect(calls).toHaveLength(2);
    expect(client.snapshot().cache.hits).toBeGreaterThanOrEqual(1);
  });
  it('serves a recently expired copy when the provider is down', async () => {
    const { client, advance } = mk([json({ v: 1 }), json('down', 503)], { env: { SCORES365_MAX_RETRIES: '0' } });
    await client.call('match.details', { matchId: 9 });
    advance(60 * 1000); // past the 20 s TTL
    const r = await client.call('match.details', { matchId: 9 });
    expect(r.meta.stale).toBe(true);
    expect(r.data).toEqual({ v: 1 });
  });
  it('stops at the daily budget', async () => {
    const { client, calls } = mk([json({})], { env: { SCORES365_DAILY_MAX: '2' } });
    await client.call('general.sports', {}, { bypassCache: true });
    await client.call('general.sports', {}, { bypassCache: true });
    await expect(client.call('general.sports', {}, { bypassCache: true })).rejects.toMatchObject({ code: 'BUDGET_EXHAUSTED' });
    expect(calls).toHaveLength(2);
  });
  it('opens the circuit breaker after repeated provider failures', async () => {
    const { client, calls } = mk([json('x', 502)], { env: { SCORES365_MAX_RETRIES: '0', SCORES365_BREAKER_THRESHOLD: '2' } });
    await client.call('general.sports', {}, { bypassCache: true }).catch(() => {});
    await client.call('general.sports', {}, { bypassCache: true }).catch(() => {});
    await expect(client.call('general.sports', {}, { bypassCache: true })).rejects.toMatchObject({ code: 'BREAKER_OPEN' });
    expect(calls).toHaveLength(2);
    expect(client.snapshot().breakerOpen).toBe(true);
  });
  it('waits for the per-minute window instead of exceeding it', async () => {
    const { client, calls, sleeps } = mk([json({})], { env: { SCORES365_MAX_RPM: '2' } });
    for (let i = 0; i < 3; i++) await client.call('general.sports', {}, { bypassCache: true });
    expect(calls).toHaveLength(3);
    expect(sleeps.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(59000);
  });
  it('helpers: Retry-After parsing and bounded backoff', () => {
    expect(parseRetryAfter('3')).toBe(3000);
    expect(parseRetryAfter(new Date(Date.now() + 5000).toUTCString())).toBeGreaterThan(3000);
    expect(parseRetryAfter('')).toBeNull();
    expect(backoffMs(0, 1000, null, () => 0)).toBe(500);
    expect(backoffMs(10, 1000, null, () => 1)).toBe(30000);
    expect(backoffMs(0, 1000, 120000)).toBe(60000);
  });
  it('cache stays bounded (LRU)', () => {
    const c = new TtlCache({ maxEntries: 3 });
    for (let i = 0; i < 10; i++) c.set('k' + i, i, 60000);
    expect(c.snapshot().entries).toBe(3);
    expect(c.get('k9').value).toBe(9);
    expect(c.get('k0')).toBeUndefined();
  });
});
