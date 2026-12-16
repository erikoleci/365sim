// Centralised HTTP client for the 365Scores Apify Server Actor.
//
// Authentication: Apify Server (Standby) Actors take the Apify API token as `Authorization: Bearer <token>` (Apify docs,
// "Server Actors": the header is the recommended way because it keeps the token out of URLs and logs). The token is never put
// in the URL, never logged, never returned to a caller -- error texts are scrubbed of it before they leave this module.
//
// Every request goes through, in order: parameter validation (endpoints.js) -> cache / single-flight (cache.js) -> circuit
// breaker -> daily budget -> per-minute window + concurrency cap -> fetch with timeout -> retry with exponential backoff and
// jitter for temporary failures (network, timeout, 429, 5xx; Retry-After honoured) -> JSON validation -> cache.
// The Actor is billed per request ($1 / 1000) and validation errors are free, which is why bad input is refused locally.

import { scores365Config } from './config.js';
import { ENDPOINT_BY_KEY, ENDPOINT_BY_PATH, buildQuery, queryString, ttlFor } from './endpoints.js';
import { TtlCache } from './cache.js';

export class Scores365Error extends Error {
  constructor(message, { status = null, code = 'PROVIDER_ERROR', retryable = false, endpoint = null } = {}) {
    super(message);
    this.name = 'Scores365Error';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.endpoint = endpoint;
  }
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const PREVIEW_BYTES = 64 * 1024;
const RECENT_MAX = 25;

export function parseRetryAfter(value, now = Date.now()) {
  if (value == null || value === '') return null;
  const s = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000);
  const at = Date.parse(s);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

export function backoffMs(attempt, baseMs, retryAfterMs = null, rand = Math.random) {
  if (retryAfterMs != null) return Math.min(60000, Math.max(0, retryAfterMs));
  const exp = baseMs * 2 ** attempt;
  return Math.min(30000, Math.round(exp / 2 + rand() * (exp / 2))); // "equal jitter"
}

const RATE_HEADERS = ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'ratelimit-limit', 'ratelimit-remaining', 'ratelimit-reset', 'retry-after'];

export class Scores365Client {
  // configFn / endpointsByKey / endpointsByPath / defaultsFor make the same client serve another Apify Server Actor
  // (providers/1xbet uses it); the defaults are the 365Scores ones.
  constructor({ fetchImpl = (...a) => globalThis.fetch(...a), now = () => Date.now(), sleep = (ms, signal) => sleepAbortable(ms, signal), env = process.env, rand = Math.random,
    configFn = scores365Config, endpointsByKey = ENDPOINT_BY_KEY, endpointsByPath = ENDPOINT_BY_PATH, defaultsFor = null, label = '365scores' } = {}) {
    this.configFn = configFn;
    this.endpointsByKey = endpointsByKey;
    this.endpointsByPath = endpointsByPath;
    this.defaultsFor = defaultsFor || ((endpoint, cfg) => ({ langId: cfg.langId, timezone: cfg.timezone, sportId: endpoint.params.some((x) => x.name === 'sportId') ? cfg.sportId : undefined }));
    this.label = label;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.sleep = sleep;
    this.env = env;
    this.rand = rand;
    const cfg = this.config();
    this.cache = new TtlCache({ maxEntries: cfg.cacheMaxEntries, now });
    this.windowLog = []; // timestamps of requests sent in the last minute
    this.active = 0;
    this.waiters = [];
    this.day = '';
    this.usedToday = 0;
    this.consecutiveFailures = 0;
    this.breakerOpenUntil = 0;
    this.shutdown = new AbortController();
    this.recent = [];
    this.stats = {
      requests: 0, successes: 0, failures: 0, retries: 0, timeouts: 0, rateLimited: 0, budgetRefusals: 0, breakerRefusals: 0,
      byStatus: {}, byEndpoint: {}, totalLatencyMs: 0,
      lastSuccessAt: null, lastErrorAt: null, lastError: null, lastRateLimit: null, breakerOpenedAt: null,
    };
  }

  config() { return this.configFn(this.env); }

  // Never let the token leak through an error text (some libraries echo request headers/URLs).
  scrub(text) {
    const tok = this.config().token;
    let s = String(text == null ? '' : text);
    if (tok) s = s.split(tok).join('***');
    return s.replace(/(authorization|token)(["'\s:=]+)[^\s"',&]+/gi, '$1$2***');
  }

  budgetDay() { return new Date(this.now()).toISOString().slice(0, 10); }

  refreshDay() {
    const d = this.budgetDay();
    if (d !== this.day) { this.day = d; this.usedToday = 0; }
  }

  // ---- concurrency + per-minute window ------------------------------------------------------------------
  async acquireSlot(signal) {
    const cfg = this.config();
    const deadline = this.now() + 65000; // a full per-minute window can need up to 60 s
    for (;;) {
      if (signal && signal.aborted) throw new Scores365Error('request aborted', { code: 'ABORTED' });
      const t = this.now();
      while (this.windowLog.length && t - this.windowLog[0] >= 60000) this.windowLog.shift();
      if (this.active < cfg.maxConcurrency && this.windowLog.length < cfg.maxPerMinute) {
        this.active++;
        this.windowLog.push(t);
        return;
      }
      if (t >= deadline) {
        this.stats.rateLimited++;
        throw new Scores365Error('local rate limit: too many requests queued', { code: 'LOCAL_RATE_LIMIT', retryable: true });
      }
      const waitFor = this.windowLog.length >= cfg.maxPerMinute ? Math.max(50, 60000 - (t - this.windowLog[0])) : 100;
      await this.sleep(Math.min(waitFor, 1000), signal);
    }
  }

  releaseSlot() { this.active = Math.max(0, this.active - 1); }

  // ---- public API -----------------------------------------------------------------------------------------
  // call('match.details', { matchId: 4627856 }) or call('/v1/match/details', {...})
  async call(endpointKeyOrPath, params = {}, { bypassCache = false, signal = null } = {}) {
    const endpoint = this.endpointsByKey.get(endpointKeyOrPath) || this.endpointsByPath.get(endpointKeyOrPath);
    if (!endpoint) throw new Scores365Error('unknown endpoint ' + endpointKeyOrPath, { code: 'UNKNOWN_ENDPOINT', status: 404 });
    const cfg = this.config();
    const query = buildQuery(endpoint, params, this.defaultsFor(endpoint, cfg));
    const qs = queryString(query);
    const key = endpoint.path + '?' + qs;
    const ttl = ttlFor(endpoint, query, this.now());
    const res = await this.cache.wrap(key, ttl, async () => {
      const { data, bytes } = await this.fetchWithRetry(endpoint, qs, signal);
      return { value: data, bytes };
    }, { bypass: bypassCache });
    return { data: res.value, meta: { endpoint: endpoint.key, path: endpoint.path, query, cached: res.cached, stale: res.stale, storedAt: res.storedAt, staleReason: res.error || null } };
  }

  async fetchWithRetry(endpoint, qs, callerSignal) {
    const cfg = this.config();
    if (!cfg.hasToken) throw new Scores365Error((cfg.tokenEnvName || 'APIFY_365SCORES_TOKEN') + ' is not set', { code: 'NO_TOKEN', endpoint: endpoint.key });
    if (this.now() < this.breakerOpenUntil) {
      this.stats.breakerRefusals++;
      throw new Scores365Error('provider temporarily paused after repeated failures (circuit breaker open)', { code: 'BREAKER_OPEN', retryable: true, endpoint: endpoint.key });
    }
    let lastErr = null;
    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
      this.refreshDay();
      if (this.usedToday >= cfg.dailyMax) {
        this.stats.budgetRefusals++;
        throw new Scores365Error(`daily request budget used (${this.usedToday}/${cfg.dailyMax})`, { code: 'BUDGET_EXHAUSTED', endpoint: endpoint.key });
      }
      const signal = anySignal([this.shutdown.signal, callerSignal]);
      await this.acquireSlot(signal);
      let retryAfterMs = null;
      try {
        this.usedToday++;
        const out = await this.fetchOnce(endpoint, qs, cfg, signal);
        this.onSuccess();
        return out;
      } catch (err) {
        lastErr = err;
        retryAfterMs = err.retryAfterMs ?? null;
        if (err.code === 'ABORTED' || !err.retryable || attempt === cfg.maxRetries) break;
        this.stats.retries++;
      } finally {
        this.releaseSlot();
      }
      await this.sleep(backoffMs(attempt, cfg.retryBaseMs, retryAfterMs, this.rand), this.shutdown.signal).catch(() => {});
      if (this.shutdown.signal.aborted) break;
    }
    this.onFailure(lastErr);
    throw lastErr;
  }

  async fetchOnce(endpoint, qs, cfg, signal) {
    const url = cfg.baseUrl + endpoint.path + (qs ? '?' + qs : '');
    const started = this.now();
    this.stats.requests++;
    this.stats.byEndpoint[endpoint.key] = (this.stats.byEndpoint[endpoint.key] || 0) + 1;
    let res;
    const timeout = AbortSignal.timeout(cfg.timeoutMs);
    try {
      res = await this.fetchImpl(url, {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + cfg.token, Accept: 'application/json' },
        signal: anySignal([signal, timeout]),
      });
    } catch (err) {
      const isTimeout = timeout.aborted || (err && (err.name === 'TimeoutError'));
      const aborted = !isTimeout && signal && signal.aborted;
      if (isTimeout) this.stats.timeouts++;
      const e = new Scores365Error(
        aborted ? 'request aborted' : isTimeout ? `timeout after ${cfg.timeoutMs}ms` : 'network error: ' + this.scrub((err && (err.cause && (err.cause.code || err.cause.message))) || (err && err.message) || err),
        { code: aborted ? 'ABORTED' : isTimeout ? 'TIMEOUT' : 'NETWORK', retryable: !aborted, endpoint: endpoint.key }
      );
      this.record(endpoint, qs, null, this.now() - started, 0, null, e.message);
      throw e;
    }
    const durationMs = this.now() - started;
    this.stats.totalLatencyMs += durationMs;
    this.stats.byStatus[res.status] = (this.stats.byStatus[res.status] || 0) + 1;
    const rate = {};
    for (const h of RATE_HEADERS) { const v = res.headers && res.headers.get && res.headers.get(h); if (v != null) rate[h] = v; }
    if (Object.keys(rate).length) this.stats.lastRateLimit = { at: this.now(), ...rate };
    let text = '';
    try { text = await res.text(); } catch (err) { text = ''; }
    const bytes = Buffer.byteLength(text || '');
    if (!res.ok) {
      const retryable = RETRYABLE_STATUS.has(res.status);
      if (res.status === 429) this.stats.rateLimited++;
      const detail = this.scrub(text).slice(0, 300);
      const err = new Scores365Error(`HTTP ${res.status}${detail ? ': ' + detail : ''}`, {
        status: res.status, code: res.status === 401 || res.status === 403 ? 'AUTH' : res.status === 429 ? 'RATE_LIMITED' : res.status >= 500 ? 'UPSTREAM' : 'BAD_REQUEST',
        retryable, endpoint: endpoint.key,
      });
      err.retryAfterMs = parseRetryAfter(rate['retry-after'], this.now());
      this.record(endpoint, qs, res.status, durationMs, bytes, text, err.message);
      throw err;
    }
    let data;
    try { data = text ? JSON.parse(text) : null; } catch {
      const err = new Scores365Error('invalid JSON from provider', { status: res.status, code: 'INVALID_JSON', retryable: true, endpoint: endpoint.key });
      this.record(endpoint, qs, res.status, durationMs, bytes, text, err.message);
      throw err;
    }
    if (data === null || typeof data !== 'object') {
      const err = new Scores365Error('unexpected response type (expected a JSON object or array)', { status: res.status, code: 'INVALID_SHAPE', retryable: false, endpoint: endpoint.key });
      this.record(endpoint, qs, res.status, durationMs, bytes, text, err.message);
      throw err;
    }
    this.record(endpoint, qs, res.status, durationMs, bytes, text, null);
    return { data, bytes };
  }

  onSuccess() {
    this.stats.successes++;
    this.stats.lastSuccessAt = this.now();
    this.consecutiveFailures = 0;
  }

  onFailure(err) {
    this.stats.failures++;
    this.stats.lastErrorAt = this.now();
    this.stats.lastError = err ? { code: err.code, status: err.status, message: this.scrub(err.message).slice(0, 300), endpoint: err.endpoint } : null;
    // Only provider-side trouble opens the breaker; our own refusals (budget, bad params, abort) do not.
    if (err && ['NETWORK', 'TIMEOUT', 'UPSTREAM', 'RATE_LIMITED', 'INVALID_JSON'].includes(err.code)) {
      this.consecutiveFailures++;
      const cfg = this.config();
      if (this.consecutiveFailures >= cfg.breakerThreshold) {
        this.breakerOpenUntil = this.now() + cfg.breakerCooldownMs;
        this.stats.breakerOpenedAt = this.now();
        this.consecutiveFailures = 0;
        console.warn(`[${this.label}] ${cfg.breakerThreshold} failures in a row -- pausing requests for ${Math.round(cfg.breakerCooldownMs / 1000)}s`);
      }
    }
  }

  record(endpoint, qs, status, durationMs, bytes, text, error) {
    this.recent.unshift({
      at: this.now(), endpoint: endpoint.key, path: endpoint.path, query: qs, status, durationMs, bytes,
      preview: text == null ? null : this.scrub(String(text).slice(0, PREVIEW_BYTES)), truncated: text != null && String(text).length > PREVIEW_BYTES, error: error ? this.scrub(error) : null,
    });
    if (this.recent.length > RECENT_MAX) this.recent.length = RECENT_MAX;
  }

  recentResponses() { return this.recent.slice(); }

  snapshot() {
    this.refreshDay();
    const cfg = this.config();
    const completed = Object.values(this.stats.byStatus).reduce((a, b) => a + b, 0);
    return {
      configured: cfg.hasToken,
      baseUrl: cfg.baseUrl,
      ...this.stats,
      avgLatencyMs: completed ? Math.round(this.stats.totalLatencyMs / completed) : null,
      usedToday: this.usedToday, dailyMax: cfg.dailyMax, budgetDay: this.day,
      inLastMinute: this.windowLog.filter((t) => this.now() - t < 60000).length, maxPerMinute: cfg.maxPerMinute,
      active: this.active, maxConcurrency: cfg.maxConcurrency,
      breakerOpen: this.now() < this.breakerOpenUntil, breakerOpenUntil: this.breakerOpenUntil || null,
      cache: this.cache.snapshot(),
    };
  }

  abortAll() { this.shutdown.abort(); }

  revive() { if (this.shutdown.signal.aborted) this.shutdown = new AbortController(); }
}

function anySignal(signals) {
  const list = signals.filter(Boolean);
  if (list.length === 1) return list[0];
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(list);
  const c = new AbortController();
  for (const s of list) { if (s.aborted) { c.abort(); break; } s.addEventListener('abort', () => c.abort(), { once: true }); }
  return c.signal;
}

function sleepAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new Scores365Error('request aborted', { code: 'ABORTED' }));
    const t = setTimeout(() => { if (signal) signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(new Scores365Error('request aborted', { code: 'ABORTED' })); };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

// One client per process: shared cache, shared budget, shared rate window.
let shared = null;
export function getScores365Client() {
  if (!shared) shared = new Scores365Client();
  return shared;
}
export const __setClientForTests = (c) => { shared = c; };
