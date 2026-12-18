// 1-3plus.org as the SECOND provider (after LondonPro365): every market LondonPro365 lacks for a game (corners, cards, results,
// goals, halves, exact score, Asian handicap ...), as 1-3plus shows it -- Bet365 prices, plus their own model prices while the
// "model markets" setting is on (THREEPLUS_MODEL_MARKETS / panel). Only markets our settlement decides by itself (markets.js).
//
// Which games: every pre-match game that kicks off within THREEPLUS_HORIZON_HOURS (THREEPLUS_ALL_UPCOMING, default on), the
// ones somebody opened in the last THREEPLUS_DEMAND_TTL_MIN minutes first; each refreshed every THREEPLUS_REFRESH_MIN (near
// kick-off THREEPLUS_REFRESH_NEAR_MIN). Odds of 15 games per request, at most THREEPLUS_BATCHES_PER_CYCLE requests a cycle.
// In play nothing is fetched or written.
//
// Session: their API answers only with an account session (cookie "token", a JWT valid ~1 day). Two ways to have one:
//   - automatic: THREEPLUS_USER + THREEPLUS_PASS in the server's .env.local. The server logs in itself
//     (POST /backend/api/users/login, the same request their site sends) whenever there is no token, it expires within
//     THREEPLUS_RELOGIN_MIN minutes, or their API answers 401/403. A failed login waits THREEPLUS_LOGIN_COOLDOWN_MIN before
//     the next try (never hammers their login).
//   - manual: the token an admin pasted in the panel (kv_store 'threeplus_token') or THREEPLUS_TOKEN.
// Token and password are never logged, never returned by any API. If both fail the provider stops and the panel says so.
//
// Gentle on their site: at most THREEPLUS_MAX_RPM requests a minute (default 12), fixture lists cached 20 min, the odds of every
// needed match in ONE odds-batch request.
import pool from '../../db.js';
import { withDbLock } from '../../london365/persist.js';
import { demandedIds, demandSize } from '../demand.js';
import { parseFixtureIndex, findTpMatch, convertBets, injectTp } from './markets.js';

const num = (v, def, min = -Infinity, max = Infinity) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };
const flag = (v, def) => (v == null || String(v).trim() === '' ? def : !/^(0|false|no|off)$/i.test(String(v).trim()));
export function tpConfig(env = process.env) {
  return {
    enabledByEnv: flag(env.THREEPLUS_FILL, true),
    modelByEnv: flag(env.THREEPLUS_MODEL_MARKETS, true),
    baseUrl: String(env.THREEPLUS_BASE_URL || 'https://1-3plus.org').replace(/\/+$/, ''),
    envToken: String(env.THREEPLUS_TOKEN || '').trim(),
    horizonHours: num(env.THREEPLUS_HORIZON_HOURS, 30, 1, 96),
    demandTtlMin: num(env.THREEPLUS_DEMAND_TTL_MIN, 60, 5, 1440),
    leagues: String(env.THREEPLUS_LEAGUES || '').split(',').map((s) => s.trim()).filter(Boolean),
    refreshMin: num(env.THREEPLUS_REFRESH_MIN, 20, 5, 720),
    refreshNearMin: num(env.THREEPLUS_REFRESH_NEAR_MIN, 8, 3, 120),
    listTtlMin: num(env.THREEPLUS_LIST_TTL_MIN, 20, 5, 240),
    maxListPages: num(env.THREEPLUS_MAX_LIST_PAGES, 15, 1, 30),
    maxPerMinute: num(env.THREEPLUS_MAX_RPM, 20, 1, 60), // the whole list (~11 pages) + 3 odds requests fit in one minute
    // every pre-match game within the horizon (opened ones first), not only the opened ones; 0 = only opened / THREEPLUS_LEAGUES
    allUpcoming: flag(env.THREEPLUS_ALL_UPCOMING, true),
    batchesPerCycle: num(env.THREEPLUS_BATCHES_PER_CYCLE, 3, 1, 10),
    timeoutMs: num(env.THREEPLUS_TIMEOUT_MS, 20000, 3000, 60000),
    intervalMs: num(env.THREEPLUS_INTERVAL_MS, 120000, 30000),
    kickoffToleranceMin: num(env.THREEPLUS_KICKOFF_TOLERANCE_MIN, 15, 1, 120),
    user: String(env.THREEPLUS_USER || '').trim(),
    pass: String(env.THREEPLUS_PASS || ''),
    // their site sends forceLogin: true (takes over the session); 0 = do not take over a session already open elsewhere
    forceLogin: flag(env.THREEPLUS_FORCE_LOGIN, true),
    reloginMin: num(env.THREEPLUS_RELOGIN_MIN, 30, 5, 600),
    loginCooldownMin: num(env.THREEPLUS_LOGIN_COOLDOWN_MIN, 15, 1, 1440),
  };
}

const TOKEN_KEY = 'threeplus_token';
const SETTING_KEY = 'threeplus_fill_enabled';
const MODEL_KEY = 'threeplus_model_markets';

export class TpError extends Error { constructor(m, code, status = null) { super(m); this.code = code; this.status = status; } }

class ThreePlusFill {
  constructor({ fetchImpl = (...a) => globalThis.fetch(...a), now = () => Date.now() } = {}) {
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.timer = null;
    this.stopped = true;
    this.busy = null;
    this.window = [];
    this.token = { at: 0, value: null };
    this.setting = { at: 0, value: null };
    this.modelSetting = { at: 0, value: null };
    this.listCache = { at: 0, fixtures: [] };
    this.perMatch = new Map(); // matchId -> { tpId, fetchedAt, noMatchUntil }
    this.state = { lastRunAt: null, lastSuccessAt: null, lastError: null, lastCycle: null, tokenExpired: false,
      requests: { total: 0, failures: 0, byPath: {} }, totals: { matchesFilled: 0, marketsAdded: 0, notFound: 0 },
      login: { lastAt: null, lastOkAt: null, lastError: null, count: 0 } };
    this.loginBusy = null;
  }

  cfg() { return tpConfig(); }

  hasCredentials() { const c = this.cfg(); return Boolean(c.user && c.pass); }

  // The token to use now; with credentials, a fresh one is fetched first when there is none or it is about to expire.
  async getToken() {
    const v = await this.storedToken();
    if (!this.hasCredentials()) return v;
    const exp = Date.parse(tokenExpiry(v) || '');
    const fresh = v && !this.state.tokenExpired && (!Number.isFinite(exp) || exp - this.now() > this.cfg().reloginMin * 60000);
    if (fresh) return v;
    try { return await this.login(); } catch { return v; } // the reason is in state.login.lastError
  }

  // POST /backend/api/users/login -> { token }. One at a time; after a failure, nothing until the cooldown is over.
  async login({ force = false } = {}) {
    if (this.loginBusy) return this.loginBusy;
    const cfg = this.cfg();
    if (!cfg.user || !cfg.pass) throw new TpError('no THREEPLUS_USER / THREEPLUS_PASS on the server', 'NO_CREDENTIALS');
    const L = this.state.login;
    if (!force && L.lastError && L.lastAt && this.now() - L.lastAt < cfg.loginCooldownMin * 60000) {
      throw new TpError('login failed recently, waiting: ' + L.lastError, 'LOGIN_COOLDOWN');
    }
    this.loginBusy = (async () => {
      L.lastAt = this.now();
      L.count++;
      this.state.requests.total++;
      this.state.requests.byPath['/backend/api/users/login'] = (this.state.requests.byPath['/backend/api/users/login'] || 0) + 1;
      const rnd = () => Math.random().toString(36).slice(2, 12).padEnd(10, '0');
      let res;
      try {
        res = await this.fetchImpl(cfg.baseUrl + '/backend/api/users/login', {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (365sim provider)' },
          body: JSON.stringify({ usernameOrEmail: cfg.user, password: cfg.pass, saveDevice: false, sessionId: `${this.now()}-${rnd()}-${rnd()}`, forceLogin: cfg.forceLogin }),
          signal: AbortSignal.timeout(cfg.timeoutMs),
        });
      } catch (err) {
        this.state.requests.failures++;
        L.lastError = 'network ' + (err && err.name === 'TimeoutError' ? 'timeout' : 'error');
        throw new TpError('login: ' + L.lastError, 'LOGIN_FAILED');
      }
      let body = null;
      try { body = JSON.parse(await res.text()); } catch { /* not JSON */ }
      const token = body && typeof body.token === 'string' ? body.token.trim() : '';
      if (!res.ok || !/^[A-Za-z0-9._-]{20,4000}$/.test(token)) {
        this.state.requests.failures++;
        // their message only (e.g. "Invalid credentials"); never the request
        const msg = body && typeof body.message === 'string' ? body.message.slice(0, 120) : '';
        L.lastError = `HTTP ${res.status}${msg ? ': ' + msg : ''}`;
        throw new TpError('login: ' + L.lastError, 'LOGIN_FAILED', res.status);
      }
      await this.saveToken(token);
      L.lastOkAt = this.now();
      L.lastError = null;
      return token;
    })().finally(() => { this.loginBusy = null; });
    return this.loginBusy;
  }

  async storedToken() {
    if (this.now() - this.token.at < 60000 && this.token.value !== null) return this.token.value;
    let v = '';
    try { const { rows } = await pool.query('SELECT value FROM kv_store WHERE key = $1', [TOKEN_KEY]); v = rows[0] ? String(rows[0].value || '') : ''; } catch { /* db hiccup */ }
    this.token = { at: this.now(), value: v || this.cfg().envToken };
    return this.token.value;
  }
  async saveToken(v) {
    await pool.query('INSERT INTO kv_store (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [TOKEN_KEY, v]);
    this.token = { at: this.now(), value: v };
    this.state.tokenExpired = false;
  }
  async setToken(value) {
    const v = String(value || '').trim().replace(/^token=/, '');
    await pool.query('INSERT INTO kv_store (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [TOKEN_KEY, v]);
    this.token = { at: this.now(), value: v || this.cfg().envToken };
    this.state.tokenExpired = false;
    return { saved: Boolean(v), expiresAt: tokenExpiry(v) };
  }

  async settingEnabled() {
    if (this.now() - this.setting.at < 30000 && this.setting.value !== null) return this.setting.value;
    try { const { rows } = await pool.query('SELECT value FROM kv_store WHERE key = $1', [SETTING_KEY]); this.setting = { at: this.now(), value: rows[0] ? rows[0].value !== 'false' : true }; }
    catch { this.setting = { at: this.now(), value: this.setting.value ?? true }; }
    return this.setting.value;
  }
  async setEnabled(v) {
    await pool.query('INSERT INTO kv_store (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [SETTING_KEY, v ? 'true' : 'false']);
    this.setting = { at: this.now(), value: Boolean(v) };
    return Boolean(v);
  }

  // "Model markets": the markets 1-3plus prices with its own model (not copied from Bet365). On by default; env off = always off.
  async modelEnabled() {
    if (!this.cfg().modelByEnv) return false;
    if (this.now() - this.modelSetting.at < 30000 && this.modelSetting.value !== null) return this.modelSetting.value;
    try { const { rows } = await pool.query('SELECT value FROM kv_store WHERE key = $1', [MODEL_KEY]); this.modelSetting = { at: this.now(), value: rows[0] ? rows[0].value !== 'false' : true }; }
    catch { this.modelSetting = { at: this.now(), value: this.modelSetting.value ?? true }; }
    return this.modelSetting.value;
  }
  async setModelEnabled(v) {
    await pool.query('INSERT INTO kv_store (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [MODEL_KEY, v ? 'true' : 'false']);
    this.modelSetting = { at: this.now(), value: Boolean(v) };
    this.perMatch.forEach((st) => { st.fetchedAt = 0; }); // re-written on the next cycle
    return Boolean(v);
  }

  // One GET to their API with the session cookie; at most maxPerMinute a minute; one retry on a network error / 5xx.
  async get(path) {
    const cfg = this.cfg();
    let token = await this.getToken();
    if (!token) throw new TpError(this.hasCredentials() ? 'no 1-3plus session: login failed (' + (this.state.login.lastError || '?') + ')' : 'no 1-3plus session token (THREEPLUS_USER/THREEPLUS_PASS, THREEPLUS_TOKEN or the panel)', 'NO_TOKEN');
    let relogged = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      const t = this.now();
      this.window = this.window.filter((x) => t - x < 60000);
      if (this.window.length >= cfg.maxPerMinute) throw new TpError('own rate limit reached, next cycle', 'RATE');
      this.window.push(t);
      this.state.requests.total++;
      const key = path.split('?')[0];
      this.state.requests.byPath[key] = (this.state.requests.byPath[key] || 0) + 1;
      let res;
      try {
        res = await this.fetchImpl(cfg.baseUrl + path, {
          headers: { Accept: 'application/json', Cookie: 'token=' + token, 'User-Agent': 'Mozilla/5.0 (365sim provider)' },
          signal: AbortSignal.timeout(cfg.timeoutMs),
        });
      } catch (err) {
        this.state.requests.failures++;
        if (attempt === 0) continue;
        throw new TpError('network: ' + (err && err.name === 'TimeoutError' ? 'timeout' : 'error'), 'NETWORK');
      }
      if (res.status === 401 || res.status === 403) {
        this.state.requests.failures++;
        this.state.tokenExpired = true;
        if (!relogged && this.hasCredentials()) { // log in again once, then the same request once more
          relogged = true;
          try { token = await this.login(); attempt--; continue; } catch { /* reason in state.login */ }
        }
        throw new TpError(this.hasCredentials() ? '1-3plus session expired and the login failed: ' + (this.state.login.lastError || '?') : '1-3plus session expired: paste a new token in the panel', 'TOKEN_EXPIRED', res.status);
      }
      if (res.status >= 500 && attempt === 0) { this.state.requests.failures++; continue; }
      if (!res.ok) { this.state.requests.failures++; throw new TpError('HTTP ' + res.status, 'HTTP', res.status); }
      try { return JSON.parse(await res.text()); } catch { this.state.requests.failures++; throw new TpError('invalid JSON', 'INVALID_JSON'); }
    }
    throw new TpError('unreachable', 'NETWORK');
  }

  // Pre-match fixture list, sorted by kick-off; pages until the latest needed kick-off is covered. Cached listTtlMin.
  async fixtures(untilMs) {
    const cfg = this.cfg();
    if (this.now() - this.listCache.at < cfg.listTtlMin * 60000 && this.listCache.complete) return this.listCache.fixtures;
    const all = new Map();
    let offset = 0, coveredUntil = 0;
    // Their list is NOT ordered by kick-off (grouped by league), so a late fixture on page 1 says nothing about the pages
    // after it: every page is read (about 11 for ~1,000 games, once per THREEPLUS_LIST_TTL_MIN). Stopping at the first
    // fixture past `untilMs` (as before 18.12.2026) read one page only and left ~90% of their games "not found".
    let complete = false;
    for (let page = 0; page < cfg.maxListPages; page++) {
      const data = await this.get(`/app/api/page-content?sport=FUTBOLL&view=prematch&markets=1&lang=sq${offset ? '&offset=' + offset : ''}`);
      for (const f of parseFixtureIndex(data)) { all.set(f.id, f); coveredUntil = Math.max(coveredUntil, f.startMs); }
      if (!data || !data.hasMore) { complete = true; break; }
      offset = Number(data.nextOffset) || offset + 100;
    }
    // an incomplete list must not be served as covering anything: the next cycle reads it again
    if (!complete) coveredUntil = 0;
    this.listCache = { at: this.now(), fixtures: [...all.values()], coveredUntil: complete ? Infinity : coveredUntil, complete };
    return this.listCache.fixtures;
  }

  start() {
    const cfg = this.cfg();
    if (!cfg.enabledByEnv) return false;
    if (!this.stopped) return true;
    this.stopped = false;
    const tick = () => {
      this.timer = null;
      this.run().catch(() => {}).finally(() => { if (!this.stopped) { this.timer = setTimeout(tick, this.cfg().intervalMs); this.timer.unref?.(); } });
    };
    this.timer = setTimeout(tick, 30000);
    this.timer.unref?.();
    console.log('[1-3plus] second provider on: every market LondonPro365 lacks (corners, cards, goals, halves ...), for opened pre-match games');
    return true;
  }
  async stop() {
    this.stopped = true;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.busy) await Promise.race([this.busy.catch(() => {}), new Promise((r) => setTimeout(r, 4000).unref?.())]);
  }

  async run({ force = false, matchIds = null } = {}) {
    if (this.busy) return { skipped: 'already running' };
    if (!force && !(this.cfg().enabledByEnv && (await this.settingEnabled()))) return { skipped: 'disabled' };
    this.busy = this.cycle({ matchIds }).finally(() => { this.busy = null; });
    return this.busy;
  }

  async cycle({ matchIds }) {
    const cfg = this.cfg();
    const now = this.now();
    this.state.lastRunAt = now;
    const out = { candidates: 0, needed: 0, linked: 0, notFound: 0, oddsRequests: 0, filled: 0, marketsAdded: 0, replacedXbet: 0, skippedLondonHas: 0, noMarkets: 0 };
    try {
      const ids = matchIds || demandedIds(cfg.demandTtlMin, now);
      const everyGame = !matchIds && cfg.allUpcoming;
      if (!everyGame && !ids.length && !cfg.leagues.length) { this.state.lastCycle = { ...out, at: now, note: 'nothing needed' }; this.state.lastSuccessAt = now; return this.state.lastCycle; }
      const { rows } = await pool.query(
        `SELECT id, league, home_team, away_team, start_time, raw_json FROM matches_cache
          WHERE status = 'UPCOMING' AND start_time::timestamptz BETWEEN $1::timestamptz AND $2::timestamptz
            AND ($5::boolean OR id = ANY($3::text[]) OR league = ANY($4::text[]))
          ORDER BY (id = ANY($3::text[])) DESC, start_time LIMIT 400`,
        [new Date(now + 2 * 60000).toISOString(), new Date(now + cfg.horizonHours * 3600000).toISOString(), ids, cfg.leagues, everyGame]);
      out.candidates = rows.length;
      const todo = [];
      for (const r of rows) {
        let ev; try { ev = JSON.parse(r.raw_json); } catch { continue; }
        const kinds = ['corners', 'cards', 'main'];
        const st = this.perMatch.get(r.id) || {};
        if (st.noMatchUntil && now < st.noMatchUntil) continue;
        const gap = (Date.parse(r.start_time) - now < 2 * 3600000 ? cfg.refreshNearMin : cfg.refreshMin) * 60000;
        if (st.fetchedAt && now - st.fetchedAt < gap) continue;
        todo.push({ r, kinds, st });
      }
      out.needed = todo.length;
      if (!todo.length) { this.state.lastCycle = { ...out, at: now }; this.state.lastSuccessAt = now; return this.state.lastCycle; }

      // link (fixture list only when a match is not linked yet)
      const notFound = [];
      if (todo.some((x) => !x.st.tpId)) {
        const latest = Math.max(...todo.map((x) => Date.parse(x.r.start_time)));
        const list = await this.fixtures(latest + 30 * 60000);
        for (const x of todo) {
          if (x.st.tpId) continue;
          const f = findTpMatch(x.r, list, cfg.kickoffToleranceMin);
          if (f) { x.st.tpId = f.id; out.linked++; continue; }
          out.notFound++;
          // not on their (complete) list: not looked up again for 45 minutes. An incomplete list proves nothing: retried.
          if (this.listCache.complete) this.perMatch.set(x.r.id, { ...x.st, noMatchUntil: now + 45 * 60000 });
          if (notFound.length < 15) notFound.push({ home: x.r.home_team, away: x.r.away_team, league: x.r.league, start: x.r.start_time });
        }
      }
      const linkedAll = todo.filter((x) => x.st.tpId).slice(0, 15 * cfg.batchesPerCycle);
      const allowModel = await this.modelEnabled();
      for (let bi = 0; bi < linkedAll.length; bi += 15) {
        const linked = linkedAll.slice(bi, bi + 15);
        // 15 matches in ONE request
        const data = await this.get(`/app/api/odds-batch?ids=${linked.map((x) => encodeURIComponent(x.st.tpId)).join('%2C')}&view=all&lang=sq&sport=football`);
        out.oddsRequests++;
        const index = (data && data.oddsIndex) || {};
        for (const x of linked) {
          x.st.fetchedAt = now;
          this.perMatch.set(x.r.id, x.st);
          const entry = index[x.st.tpId];
          if (!entry) continue;
          // their pre-match answer only: a game they already show live is left alone (in play we write nothing)
          if (entry._scope === 'live') continue;
          const converted = convertBets(entry.bets, { allowModel });
          if (!converted.corners.length && !converted.cards.length && !converted.main.length) out.noMarkets++;
          const summary = await this.write(x.r.id, converted, x.kinds); // also removes what they no longer show
          if (summary) { out.skippedLondonHas += summary.skippedFamilies + summary.skippedLondonHas.length; }
          if (summary && summary.added) { out.filled++; out.marketsAdded += summary.added; out.replacedXbet += summary.replacedXbet; }
        }
      }
      this.prune(now);
      this.state.totals.matchesFilled += out.filled;
      this.state.totals.marketsAdded += out.marketsAdded;
      this.state.totals.notFound += out.notFound;
      if (notFound.length) this.state.lastNotFound = { at: now, listSize: (this.listCache.fixtures || []).length, listComplete: Boolean(this.listCache.complete), matches: notFound };
      this.state.lastSuccessAt = now;
      this.state.lastError = null;
      this.state.lastCycle = { ...out, at: now };
      if (out.filled) console.log('[1-3plus] ' + JSON.stringify(this.state.lastCycle));
      return this.state.lastCycle;
    } catch (err) {
      this.state.lastError = { at: now, message: String(err.message || err).slice(0, 200), code: err.code || null };
      return { error: this.state.lastError };
    }
  }

  async write(matchId, converted, kinds) {
    return withDbLock(matchId, async () => {
      const { rows } = await pool.query("SELECT raw_json FROM matches_cache WHERE id = $1 AND status = 'UPCOMING'", [matchId]);
      if (!rows[0]) return null;
      const { ev, summary } = injectTp(JSON.parse(rows[0].raw_json), converted, kinds);
      const json = JSON.stringify(ev);
      if (json === rows[0].raw_json) return { ...summary, added: 0 };
      await pool.query("UPDATE matches_cache SET raw_json = $2 WHERE id = $1 AND status = 'UPCOMING'", [matchId, json]);
      return summary;
    });
  }

  prune(now) {
    for (const [id, st] of this.perMatch) if ((st.fetchedAt || 0) < now - 2 * 86400000 && (st.noMatchUntil || 0) < now) this.perMatch.delete(id);
  }

  async status() {
    const cfg = this.cfg();
    const token = await this.storedToken();
    return {
      envEnabled: cfg.enabledByEnv, settingEnabled: await this.settingEnabled(),
      modelMarkets: await this.modelEnabled(), modelMarketsEnv: cfg.modelByEnv, running: !this.stopped, busy: Boolean(this.busy),
      hasToken: Boolean(token), tokenExpiresAt: tokenExpiry(token), tokenExpired: this.state.tokenExpired,
      autoLogin: this.hasCredentials(), login: { ...this.state.login },
      demandMatches: demandSize(), trackedMatches: this.perMatch.size, leagues: cfg.leagues,
      lastRunAt: this.state.lastRunAt, lastSuccessAt: this.state.lastSuccessAt, lastError: this.state.lastError, lastCycle: this.state.lastCycle, lastNotFound: this.state.lastNotFound || null,
      requests: this.state.requests, totals: this.state.totals,
    };
  }
}

// Expiry of their JWT (to warn in the panel). Only the "exp" claim is read; the token itself never leaves the server.
export function tokenExpiry(token) {
  try {
    const part = String(token || '').split('.')[1];
    if (!part) return null;
    const p = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return p.exp ? new Date(p.exp * 1000).toISOString() : null;
  } catch { return null; }
}

let shared = null;
export function getThreePlusFill() { if (!shared) shared = new ThreePlusFill(); return shared; }
export const __newTpFillForTests = (opts) => new ThreePlusFill(opts);
