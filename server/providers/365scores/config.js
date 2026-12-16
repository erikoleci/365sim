// 365Scores provider (Apify Server/Standby Actor superapis/365scores) -- configuration.
// Everything is read from the environment at call time (not at import) so tests and a restart-free env change behave the same.
// The token is only ever read here and in client.js; it is never logged, returned by an API route, or sent to the browser.

const num = (v, def, min = -Infinity, max = Infinity) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
};
const flag = (v, def) => {
  if (v == null || String(v).trim() === '') return def;
  return !/^(0|false|no|off)$/i.test(String(v).trim());
};

export const DEFAULT_BASE_URL = 'https://superapis--365scores.apify.actor';

export function scores365Config(env = process.env) {
  const token = String(env.APIFY_365SCORES_TOKEN || '').trim();
  return {
    token,
    hasToken: token.length > 0,
    baseUrl: String(env.SCORES365_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ''),
    // Every documented endpoint requires langId + timezone; these are the defaults used when a caller does not pass them.
    langId: num(env.SCORES365_LANG_ID, 1, 1),
    timezone: String(env.SCORES365_TIMEZONE || 'Europe/Berlin'),
    sportId: num(env.SCORES365_SPORT_ID, 1, 1), // 1 = football in 365Scores
    // HTTP behaviour
    timeoutMs: num(env.SCORES365_TIMEOUT_MS, 30000, 3000, 120000), // the Standby actor cold-starts after 5 idle minutes
    maxRetries: num(env.SCORES365_MAX_RETRIES, 3, 0, 6),
    retryBaseMs: num(env.SCORES365_RETRY_BASE_MS, 1000, 100, 30000),
    maxPerMinute: num(env.SCORES365_MAX_RPM, 60, 1, 6000),
    maxConcurrency: num(env.SCORES365_MAX_CONCURRENCY, 2, 1, 16),
    dailyMax: num(env.SCORES365_DAILY_MAX, 3000, 1), // the actor bills $1 per 1000 requests
    breakerThreshold: num(env.SCORES365_BREAKER_THRESHOLD, 5, 1, 100),
    breakerCooldownMs: num(env.SCORES365_BREAKER_COOLDOWN_MS, 120000, 5000),
    // Cache
    cacheMaxEntries: num(env.SCORES365_CACHE_MAX, 500, 10, 20000),
    // Live synchronisation
    syncEnabledByEnv: flag(env.SCORES365_SYNC, true),
    liveIntervalMs: num(env.SCORES365_LIVE_INTERVAL_MS, 60000, 15000),
    idleIntervalMs: num(env.SCORES365_IDLE_INTERVAL_MS, 600000, 60000),
    detailsPerCycle: num(env.SCORES365_DETAILS_PER_CYCLE, 6, 0, 100),
    detailsMinGapMs: num(env.SCORES365_DETAILS_MIN_GAP_MS, 120000, 15000),
    statsMinGapMs: num(env.SCORES365_STATS_MIN_GAP_MS, 300000, 30000),
    lineupsWindowMin: num(env.SCORES365_LINEUPS_WINDOW_MIN, 75, 0, 600),
    kickoffToleranceMin: num(env.SCORES365_MATCH_KICKOFF_TOLERANCE_MIN, 15, 1, 180),
    autoLinkMinConfidence: num(env.SCORES365_AUTOLINK_MIN_CONFIDENCE, 0.8, 0.5, 1),
    retentionDays: num(env.SCORES365_RETENTION_DAYS, 14, 1, 365),
  };
}
