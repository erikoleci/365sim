import { createHmac } from 'crypto';
import { softaggConfig } from './config.js';
import { playerIdFor } from '../extcasino/wallet.js';

export class SoftaggError extends Error {
  constructor(kind, message) { super(message); this.name = 'SoftaggError'; this.kind = kind; } // CONFIG | TRANSPORT | BAD_RESPONSE | BUSINESS
}

// One POST to the aggregator's single endpoint. Never follows redirects, never logs keys or bodies, never retried here.
export async function softPost(method, params = {}, { cfg = softaggConfig(), fetchImpl = fetch } = {}) {
  if (!cfg.ready) throw new SoftaggError('CONFIG', `SoftAggregator is not set up: ${cfg.missing.join(', ')}`);
  const started = Date.now();
  let res; let text;
  try {
    res = await fetchImpl(cfg.baseUrl, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(cfg.timeoutMs),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_login: cfg.login, api_password: cfg.password, method, ...params }),
    });
    text = await res.text();
  } catch (e) {
    console.log(`[softagg] ${method} result=${e.name === 'TimeoutError' ? 'timeout' : 'network-error'} ms=${Date.now() - started}`);
    throw new SoftaggError('TRANSPORT', e.name === 'TimeoutError' ? 'SoftAggregator did not answer in time' : 'SoftAggregator could not be reached');
  }
  let json; try { json = JSON.parse(text); } catch { json = null; }
  if (!json || typeof json !== 'object') {
    console.log(`[softagg] ${method} result=http-${res.status} ms=${Date.now() - started}`);
    throw new SoftaggError('BAD_RESPONSE', `Unexpected answer from SoftAggregator (HTTP ${res.status})`);
  }
  console.log(`[softagg] ${method} error=${json.error} ms=${Date.now() - started}`);
  if (Number(json.error) !== 0) throw new SoftaggError('BUSINESS', String(json.message || json.msg || `error ${json.error}`).slice(0, 200));
  return json.response;
}

// The aggregator wants a player login and password even for free play. Derived from the id with the salt key, so it is stable and secret.
export const demoPlayer = (userId, cfg = softaggConfig()) => ({
  user_username: `demo_${String(userId).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)}`,
  user_password: createHmac('sha256', cfg.salt).update(`demo:${userId}`).digest('hex').slice(0, 24),
});

let cache = { at: 0, games: null };
export const _resetCache = () => { cache = { at: 0, games: null }; };
const TTL = 10 * 60 * 1000;

/** The catalogue, kept in memory for 10 minutes so browsing never hammers the aggregator. */
export async function loadGames(opts = {}, now = Date.now()) {
  if (cache.games && now - cache.at < TTL) return cache.games;
  const rows = await softPost('getGameList', {}, opts);
  if (!Array.isArray(rows)) throw new SoftaggError('BAD_RESPONSE', 'getGameList did not return a list');
  cache = {
    at: now,
    games: rows.filter((g) => g && g.id_hash).map((g) => ({
      hash: String(g.id_hash), name: String(g.name || ''), provider: String(g.provider || ''), providerName: String(g.provider_name || g.provider || ''),
      type: String(g.game_type || g.type || ''), category: String(g.category || ''), image: typeof g.image === 'string' && g.image.startsWith('https://') ? g.image : null,
      demo: g.play_for_fun_supported !== false && g.play_for_fun_supported !== 0 && g.play_for_fun_supported !== '0',
    })),
  };
  return cache.games;
}

export async function demoLaunchUrl({ userId, hash, device = 'desktop', lang = 'en', currency = 'EUR' }, opts = {}) {
  const cfg = opts.cfg ?? softaggConfig();
  const url = await softPost('getGameDemo', {
    ...demoPlayer(userId, cfg), gameid: hash, lang, currency, device: device === 'mobile' ? 'mobile' : 'desktop', homeurl: '',
  }, { ...opts, cfg });
  if (typeof url !== 'string' || !/^https:\/\//.test(url)) throw new SoftaggError('BAD_RESPONSE', 'The launch address is not an https link');
  return url;
}

// Real-money launch (our credit): only for a player the wallet callbacks accept (a super admin while the test lasts). The aggregator
// refuses test or placeholder email addresses, so the real email and phone come from the .env of the server, never invented.
export async function realLaunchUrl({ userId, hash, currency, device = 'desktop', lang = 'en', email: givenEmail, phone: givenPhone }, opts = {}) {
  const cfg = opts.cfg ?? softaggConfig();
  if (!cfg.wallet) throw new SoftaggError('CONFIG', 'Wallet play is off: set SOFTAGG_WALLET=1');
  if (!['ALL', 'EUR'].includes(currency)) throw new SoftaggError('BAD_RESPONSE', 'currency must be ALL or EUR');
  const username = await (opts.playerIdFor ?? playerIdFor)('softagg', userId);
  // Email and phone: the explicit values if given, otherwise built from this site's own data as agreed with the provider
  // (SOFTAGG_PLAYER_EMAIL_DOMAIN: <player id>@<domain>, SOFTAGG_PLAYER_PHONE: one number for all).
  const email = givenEmail || (cfg.playerEmailDomain ? `${username}@${cfg.playerEmailDomain}` : '');
  const phone = givenPhone || cfg.playerPhone;
  if (!email || !phone) throw new SoftaggError('CONFIG', 'Set SOFTAGG_PLAYER_EMAIL_DOMAIN and SOFTAGG_PLAYER_PHONE (as agreed with the provider) or SOFTAGG_TEST_EMAIL and SOFTAGG_TEST_PHONE in .env');
  const url = await softPost('getGame', {
    user_username: username, user_password: createHmac('sha256', cfg.salt).update(`real:${userId}`).digest('hex').slice(0, 24),
    gameid: hash, lang, currency, email, phone, device: device === 'mobile' ? 'mobile' : 'desktop', homeurl: '', play_for_fun: 0,
  }, { ...opts, cfg });
  if (typeof url !== 'string' || !/^https:\/\//.test(url)) throw new SoftaggError('BAD_RESPONSE', 'The launch address is not an https link');
  return url;
}
