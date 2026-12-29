// AG GAME configuration. Secrets come from the environment only and never leave the server.
//
// AG publishes the paths, the signing method and SOME fields; the rest is handed over during onboarding. What is not published is not
// guessed here: it is read from AG_CONTRACT (JSON), and until it is filled in the feature that needs it refuses to run and says what
// is missing. Documentation: https://aggameapi.com/en/api-docs/ (V5.0.0) and https://github.com/aggameapi/ag-game-api-docs
export const PROVIDER = 'ag';
export const SIGN_TYPE = 'HmacSHA256';
export const TIMESTAMP_FORMATS = ['ms', 's', 'iso'];
export const CALLBACKS = ['balance', 'player', 'bet', 'win', 'cancel'];

export const PATHS = {
  providers: '/game/v5/providers',
  categories: '/game/v5/categories',
  games: '/game/v5/games',
  gameUrl: '/game/v5/game/url',
  gameRecord: '/game/v5/game/record',
};

const DEFAULT_CONTRACT = {
  timestampFormat: null, // how X-TIMESTAMP is written: ms | s | iso
  callbacks: ['win'], // the only callback whose fields AG publishes; add the others once their fields are confirmed
  freeStake: null, // bet_win with isFree=true and betAmount > 0: 'debit' or 'ignore' the stake
  currencies: {}, // our wallet -> AG currencyCode, e.g. { "ALL": "AL_ALL", "EUR": "DE_EUR" }
  playerResponse: null, // /player/info: AG field -> playerId | nickName | currencyCode | balance
  requests: {}, // extra body fields per call: { "providers": {...}, "categories": {...}, "games": {...} }
  providers: null, // { list, code, name, logo? }: paths inside the answer; "." = the item itself
  categories: null, // { list, code, name }
  games: null, // { list, code, name, provider, category?, image? }
  gamesPageSize: 100,
  categoryPaging: false, // true = AG's V5 way: /categories first, then /games once per category with pageIndex (the category is the vendor)
};

export function parseContract(raw) {
  if (!raw) return { contract: DEFAULT_CONTRACT, error: null };
  try {
    const c = JSON.parse(raw);
    if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error('must be a JSON object');
    const unknown = Object.keys(c).filter((k) => !(k in DEFAULT_CONTRACT));
    if (unknown.length) throw new Error(`unknown keys: ${unknown.join(', ')}`);
    const out = { ...DEFAULT_CONTRACT, ...c };
    if (out.timestampFormat !== null && !TIMESTAMP_FORMATS.includes(out.timestampFormat)) throw new Error('timestampFormat must be ms, s or iso');
    if (!Array.isArray(out.callbacks) || out.callbacks.some((x) => !CALLBACKS.includes(x))) throw new Error(`callbacks must be among ${CALLBACKS.join(', ')}`);
    if (![null, 'debit', 'ignore'].includes(out.freeStake)) throw new Error('freeStake must be debit or ignore');
    const codes = Object.entries(out.currencies || {});
    if (codes.some(([k, v]) => !['ALL', 'EUR'].includes(k) || typeof v !== 'string' || !v)) throw new Error('currencies may only map ALL and EUR');
    if (new Set(codes.map(([, v]) => v)).size !== codes.length) throw new Error('ALL and EUR need different currency codes');
    return { contract: out, error: null };
  } catch (e) {
    return { contract: DEFAULT_CONTRACT, error: `AG_CONTRACT: ${e.message}` };
  }
}

const list = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);

export function loadAgConfig(env = process.env) {
  const { contract, error } = parseContract(env.AG_CONTRACT);
  const baseUrl = String(env.AG_BASE_URL || '').trim().replace(/\/+$/, '');
  const local = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(baseUrl) && env.NODE_ENV !== 'production'; // local tests only
  const cfg = {
    enabled: env.AG_ENABLED === '1',
    environment: env.AG_ENV === 'production' ? 'production' : 'test',
    baseUrl,
    merchantCode: String(env.AG_MERCHANT_CODE || '').trim(),
    secretKey: String(env.AG_SECRET_KEY || '').trim(),
    contentProcessingType: String(env.AG_CONTENT_PROCESSING_TYPE || '').trim(),
    language: String(env.AG_LANGUAGE || 'en').trim(),
    returnUrl: String(env.AG_RETURN_URL || '').trim(),
    // Hosts a game may be opened from (exact host, or .example.com for its subdomains). Also the only ones the page may frame.
    gameHosts: list(env.AG_GAME_HOSTS).map((h) => h.toLowerCase()).filter((h) => /^\.?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)),
    callbackIps: list(env.AG_CALLBACK_IPS),
    timeoutMs: Number(env.AG_TIMEOUT_MS) > 0 ? Number(env.AG_TIMEOUT_MS) : 10000,
    maxSkewMs: Number(env.AG_MAX_SKEW_MS) > 0 ? Number(env.AG_MAX_SKEW_MS) : 5 * 60 * 1000,
    contract,
  };
  const missing = [];
  if (!cfg.enabled) missing.push('AG_ENABLED=1');
  if (!baseUrl) missing.push('AG_BASE_URL');
  else if (!local && !/^https:\/\/[^/\s?#]+(\/[^\s?#]*)?$/.test(baseUrl)) missing.push('AG_BASE_URL (https://)');
  if (!cfg.merchantCode) missing.push('AG_MERCHANT_CODE');
  if (!cfg.secretKey) missing.push('AG_SECRET_KEY');
  if (!cfg.contentProcessingType) missing.push('AG_CONTENT_PROCESSING_TYPE');
  if (error) missing.push(error);
  if (!contract.timestampFormat) missing.push('AG_CONTRACT.timestampFormat');
  cfg.missing = missing; // needed to talk to AG at all
  cfg.ready = missing.length === 0;

  const catalog = (contract.categoryPaging ? ['categories', 'games'] : ['providers', 'games']).filter((k) => !contract[k]).map((k) => `AG_CONTRACT.${k}`);
  const launch = [];
  if (!Object.keys(contract.currencies).length) launch.push('AG_CONTRACT.currencies');
  if (!contract.callbacks.includes('balance')) launch.push('AG_CONTRACT.callbacks: balance');
  if (!cfg.gameHosts.length) launch.push('AG_GAME_HOSTS');
  if (contract.callbacks.includes('player') && !contract.playerResponse) launch.push('AG_CONTRACT.playerResponse');
  cfg.missingCatalog = catalog;
  cfg.missingLaunch = launch;
  cfg.canSync = cfg.ready && !catalog.length;
  cfg.canLaunch = cfg.ready && !launch.length;
  return cfg;
}

let current = null;
export const agConfig = () => (current ??= loadAgConfig());
export const resetAgConfig = () => { current = null; }; // tests

export const walletCurrencyFor = (cfg, code) => Object.keys(cfg.contract.currencies).find((k) => cfg.contract.currencies[k] === code) || null;
export const gameHostAllowed = (cfg, host) => cfg.gameHosts.some((h) => (h.startsWith('.') ? host.endsWith(h) : host === h));
/** CSP frame-src sources for the game hosts. */
export const frameSources = (cfg) => (cfg.enabled ? cfg.gameHosts.map((h) => `https://${h.startsWith('.') ? `*${h}` : h}`) : []);
