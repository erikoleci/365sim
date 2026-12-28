// SoftAggregator (second external casino provider). DEMO ONLY for now: the catalogue and free-play launches, super admin only.
// Secrets come from the environment (server .env) and never reach the browser. Nothing here touches wallets or balances.
const DEFAULT_URL = 'https://api.softaggregator.com/api/v1';

const list = (v) => String(v || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

export function softaggConfig(env = process.env) {
  // The account's keys may already sit in .env under the plain names the provider's welcome message uses (API_LOGIN, API_PASSWORD, SALT_KEY, API_BASE_URL).
  const baseUrl = String(env.SOFTAGG_API_URL || env.API_BASE_URL || DEFAULT_URL).trim().replace(/\/+$/, '');
  const login = String(env.SOFTAGG_API_LOGIN || env.API_LOGIN || '').trim();
  const password = String(env.SOFTAGG_API_PASSWORD || env.API_PASSWORD || '').trim();
  const salt = String(env.SOFTAGG_SALT_KEY || env.SALT_KEY || '').trim();
  const gameHosts = list(env.SOFTAGG_GAME_HOSTS); // hosts the demo frame may load from ('*' = any https host)
  const missing = [];
  if (env.SOFTAGG_ENABLED !== '1') missing.push('SOFTAGG_ENABLED=1');
  if (!login) missing.push('SOFTAGG_API_LOGIN');
  if (!password) missing.push('SOFTAGG_API_PASSWORD');
  if (!salt) missing.push('SOFTAGG_SALT_KEY');
  if (!/^https:\/\//.test(baseUrl)) missing.push('SOFTAGG_API_URL must be https');
  const wallet = env.SOFTAGG_WALLET === '1';
  const playerEmailDomain = String(env.SOFTAGG_PLAYER_EMAIL_DOMAIN || '').trim().toLowerCase();
  const playerPhone = String(env.SOFTAGG_PLAYER_PHONE || '').trim();
  const walletRoles = env.SOFTAGG_WALLET_ROLES === 'all' ? 'all' : 'super'; // who may play with our credit: super admin only until the test is done
  return { wallet, playerEmailDomain, playerPhone, walletRoles, enabled: env.SOFTAGG_ENABLED === '1', ready: missing.length === 0, missing, baseUrl, login, password, salt, gameHosts, timeoutMs: 15000 };
}

export const hostAllowed = (cfg, host) => cfg.gameHosts.includes('*') || cfg.gameHosts.some((h) => (h.startsWith('.') ? host.endsWith(h) : host === h));
/** CSP frame-src sources for the demo frame (none while the feature is off). */
export const softaggFrameSources = (cfg) => (!cfg.enabled ? [] : cfg.gameHosts.includes('*') ? ['https:'] : cfg.gameHosts.map((h) => `https://${h.startsWith('.') ? `*${h}` : h}`));
