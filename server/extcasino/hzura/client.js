import { hzuraConfig } from './config.js';

/** kind: CONFIG (not set up) | TRANSPORT (no answer) | BAD_RESPONSE (not JSON) | BUSINESS (HZURA answered with an error) */
export class HzuraError extends Error {
  constructor(kind, message, { code = null, httpStatus = null } = {}) {
    super(message); this.name = 'HzuraError'; this.kind = kind; this.hzCode = code; this.httpStatus = httpStatus;
  }
}

// One call. Never retried here. Logs only method, path, status and time; the key is never logged.
export async function hzuraCall(method, path, { query, body, cfg = hzuraConfig(), fetchImpl = fetch } = {}) {
  if (!cfg.ready) throw new HzuraError('CONFIG', `HZURA is not configured: ${cfg.missing.join('; ')}`);
  const qs = query ? `?${new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)]))}` : '';
  const started = Date.now();
  const log = (result) => console.log(`[hzura] ${method} ${path} result=${result} ms=${Date.now() - started}`);
  let res; let text;
  try {
    res = await fetchImpl(cfg.baseUrl + path + qs, {
      method,
      redirect: 'error', // a request with the key must never follow a redirect to another host
      signal: AbortSignal.timeout(cfg.timeoutMs),
      headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    text = await res.text();
  } catch (e) {
    log(e.name === 'TimeoutError' ? 'timeout' : 'network-error');
    throw new HzuraError('TRANSPORT', e.name === 'TimeoutError' ? 'HZURA did not answer in time' : 'HZURA could not be reached');
  }
  let json;
  try { json = JSON.parse(text); } catch { json = null; }
  log(`http-${res.status}`);
  if (!res.ok) {
    const code = typeof json?.error === 'string' ? json.error.slice(0, 80) : null;
    throw new HzuraError('BUSINESS', String(json?.message || code || `HTTP ${res.status}`).slice(0, 200), { code, httpStatus: res.status });
  }
  if (!json || typeof json !== 'object') throw new HzuraError('BAD_RESPONSE', `Unexpected answer from HZURA (HTTP ${res.status})`, { httpStatus: res.status });
  return json;
}

export const listProviders = (opts) => hzuraCall('GET', '/api/v1/casino/providers', opts);
export const listCategories = (opts) => hzuraCall('GET', '/api/v1/casino/categories', opts);
export const listGames = (query, opts) => hzuraCall('GET', '/api/v1/casino/games', { ...opts, query });
export function launchGame(gameId, { playerId, currency, device, displayName, returnUrl, language }, opts = {}) {
  const cfg = opts.cfg ?? hzuraConfig();
  return hzuraCall('POST', `/api/v1/casino/games/${encodeURIComponent(gameId)}/launch`, {
    ...opts, cfg,
    body: { player_id: playerId, currency: String(currency).toLowerCase(), language: language || cfg.language, device, mode: 'real', display_name: displayName, ...(returnUrl || cfg.returnUrl ? { return_url: returnUrl || cfg.returnUrl } : {}) },
  });
}
