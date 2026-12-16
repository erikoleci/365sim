import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Server-side login to 1-3plus (THREEPLUS_USER / THREEPLUS_PASS), as their site does it (16.12.2026):
//   POST /backend/api/users/login  { usernameOrEmail, password, saveDevice: false, sessionId, forceLogin: true }
//   200 -> { message: "Login successful", token: "<JWT>", user: {...}, userId }
// The tokens below are made up (only their "exp" claim matters).
const kv = new Map();
vi.mock('../server/db.js', () => {
  const query = async (sql, params = []) => {
    if (/SELECT value FROM kv_store/.test(sql)) return { rows: kv.has(params[0]) ? [{ value: kv.get(params[0]) }] : [] };
    if (/INSERT INTO kv_store/.test(sql)) { kv.set(params[0], params[1]); return { rows: [] }; }
    return { rows: [] };
  };
  return { pool: { query }, default: { query } };
});

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (expSec) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ id: 1, exp: expSec })}.fakesignaturefakesignature`;
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) });

describe('1-3plus: the server logs in by itself', async () => {
  const { __newTpFillForTests } = await import('../server/providers/threeplus/fill.js');
  const NOW = Date.parse('2026-12-16T14:00:00Z');
  const env = { ...process.env };
  beforeEach(() => { kv.clear(); process.env.THREEPLUS_USER = 'someuser'; process.env.THREEPLUS_PASS = 'some-pass'; });
  afterEach(() => { process.env = { ...env }; });

  it('no token -> logs in with the same request their site sends, stores the token, uses it as the cookie', async () => {
    const fresh = jwt(NOW / 1000 + 86400);
    const calls = [];
    const svc = __newTpFillForTests({ now: () => NOW, fetchImpl: async (url, opts = {}) => {
      calls.push({ url, opts });
      if (url.endsWith('/backend/api/users/login')) return json(200, { message: 'Login successful', token: fresh, userId: 1 });
      return json(200, { fixtureIndex: {} });
    } });
    await svc.get('/app/api/page-content?x=1');
    expect(calls[0].url).toBe('https://1-3plus.org/backend/api/users/login');
    expect(calls[0].opts.method).toBe('POST');
    const body = JSON.parse(calls[0].opts.body);
    expect(body).toMatchObject({ usernameOrEmail: 'someuser', password: 'some-pass', saveDevice: false, forceLogin: true });
    expect(body.sessionId).toMatch(/^\d+-[a-z0-9]{10}-[a-z0-9]{10}$/);
    expect(calls[1].opts.headers.Cookie).toBe('token=' + fresh);
    expect(kv.get('threeplus_token')).toBe(fresh);
    const st = await svc.status();
    expect(st).toMatchObject({ autoLogin: true, hasToken: true });
    expect(JSON.stringify(st)).not.toContain(fresh);       // the token is never returned
    expect(JSON.stringify(st)).not.toContain('some-pass'); // nor the password
  });

  it('a token about to expire is replaced before use; a fresh one is not', async () => {
    kv.set('threeplus_token', jwt(NOW / 1000 + 10 * 60)); // 10 minutes left (< 30)
    let logins = 0;
    const fresh = jwt(NOW / 1000 + 86400);
    const svc = __newTpFillForTests({ now: () => NOW, fetchImpl: async (url) => {
      if (url.endsWith('/login')) { logins++; return json(200, { token: fresh }); }
      return json(200, {});
    } });
    await svc.get('/app/api/a');
    await svc.get('/app/api/b');
    expect(logins).toBe(1);
  });

  it('401 from their API -> one new login, the same request again', async () => {
    kv.set('threeplus_token', jwt(NOW / 1000 + 86400)); // looks valid, but they ended the session
    const fresh = jwt(NOW / 1000 + 86400 + 60);
    const seen = [];
    const svc = __newTpFillForTests({ now: () => NOW, fetchImpl: async (url, opts = {}) => {
      if (url.endsWith('/login')) return json(200, { token: fresh });
      seen.push(opts.headers.Cookie);
      return opts.headers.Cookie === 'token=' + fresh ? json(200, { ok: 1 }) : json(401, { code: 'SESSION_EXPIRED' });
    } });
    expect(await svc.get('/app/api/odds-batch?ids=1')).toEqual({ ok: 1 });
    expect(seen).toHaveLength(2);
  });

  it('wrong password: says why, never retries the login inside the cooldown, no secret in the message', async () => {
    let logins = 0;
    const svc = __newTpFillForTests({ now: () => NOW, fetchImpl: async (url) => {
      if (url.endsWith('/login')) { logins++; return json(401, { message: 'Invalid credentials' }); }
      return json(200, {});
    } });
    await expect(svc.get('/app/api/a')).rejects.toMatchObject({ code: 'NO_TOKEN' });
    await expect(svc.get('/app/api/a')).rejects.toMatchObject({ code: 'NO_TOKEN' });
    expect(logins).toBe(1);
    const st = await svc.status();
    expect(st.login.lastError).toBe('HTTP 401: Invalid credentials');
    expect(JSON.stringify(st)).not.toContain('some-pass');
  });

  it('without credentials nothing changes: the pasted token is used, no login request', async () => {
    delete process.env.THREEPLUS_USER; delete process.env.THREEPLUS_PASS;
    kv.set('threeplus_token', jwt(NOW / 1000 + 60));
    const urls = [];
    const svc = __newTpFillForTests({ now: () => NOW, fetchImpl: async (url) => { urls.push(url); return json(200, {}); } });
    await svc.get('/app/api/a');
    expect(urls).toEqual(['https://1-3plus.org/app/api/a']);
    expect((await svc.status()).autoLogin).toBe(false);
  });
});
