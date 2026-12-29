// HZURA GAME configuration (https://www.hzura.com/developers/casino-api). Keys come from the environment only and never leave the server.
//   HZURA_ENABLED=1, HZURA_API_KEY, HZURA_SIGNING_SECRET (signs the wallet callbacks HZURA sends us),
//   HZURA_BASE_URL (default https://api.hzura.com; the sandbox address is given by HZURA), HZURA_GAME_HOSTS (hosts a game may be opened from),
//   HZURA_FRAME_ANY=1 (let the game frame follow HZURA's redirect to any https studio domain; the first game address is still checked),
//   HZURA_CALLBACK_IPS (optional allow-list of HZURA's callback addresses), HZURA_LANGUAGE (default en-US), HZURA_RETURN_URL (optional).
export const PROVIDER = 'hzura';
export const WALLET_CURRENCY = 'EUR'; // the only currency HZURA confirmed for this account

const list = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);

export function loadHzuraConfig(env = process.env) {
  const baseUrl = String(env.HZURA_BASE_URL || 'https://api.hzura.com').trim().replace(/\/+$/, '');
  const cfg = {
    enabled: env.HZURA_ENABLED === '1',
    baseUrl,
    apiKey: String(env.HZURA_API_KEY || '').trim(),
    signingSecret: String(env.HZURA_SIGNING_SECRET || '').trim(),
    language: String(env.HZURA_LANGUAGE || 'en-US').trim(),
    returnUrl: String(env.HZURA_RETURN_URL || '').trim(),
    gameHosts: list(env.HZURA_GAME_HOSTS).map((h) => h.toLowerCase()).filter((h) => /^\.?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)),
    callbackIps: list(env.HZURA_CALLBACK_IPS),
    frameAny: env.HZURA_FRAME_ANY === '1',
    timeoutMs: Number(env.HZURA_TIMEOUT_MS) > 0 ? Number(env.HZURA_TIMEOUT_MS) : 10000,
    maxSkewSec: 300, // documented: reject a timestamp more than 300 seconds from now
  };
  const missing = [];
  if (!cfg.enabled) missing.push('HZURA_ENABLED=1');
  if (!/^https:\/\/[^/\s?#]+(\/[^\s?#]*)?$/.test(baseUrl)) missing.push('HZURA_BASE_URL (https://)');
  if (!cfg.apiKey) missing.push('HZURA_API_KEY');
  cfg.missing = missing; // needed to talk to HZURA at all
  cfg.ready = missing.length === 0;
  const launch = [];
  if (!cfg.signingSecret) launch.push('HZURA_SIGNING_SECRET');
  if (!cfg.gameHosts.length) launch.push('HZURA_GAME_HOSTS');
  cfg.missingLaunch = launch;
  cfg.canSync = cfg.ready;
  cfg.canLaunch = cfg.ready && !launch.length;
  return cfg;
}

let current = null;
export const hzuraConfig = () => (current ??= loadHzuraConfig());
export const resetHzuraConfig = () => { current = null; }; // tests

export const gameHostAllowed = (cfg, host) => cfg.gameHosts.some((h) => (h.startsWith('.') ? host.endsWith(h) : host === h));
/** CSP frame-src sources for the game hosts. HZURA games redirect to the studio's own domain, which is not fixed: frameAny allows any https frame (only our own code creates the frame, with an address checked on the server). */
export const frameSources = (cfg) => (!cfg.enabled ? [] : cfg.frameAny ? ['https:'] : cfg.gameHosts.map((h) => `https://${h.startsWith('.') ? `*${h}` : h}`));
