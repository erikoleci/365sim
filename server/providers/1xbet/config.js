// 1xBet odds (Apify Server Actor superapis/1xbet) -- configuration. A BACKUP odds source: it only fills the corner and
// yellow-card markets that LondonPro365 does not offer for a match, and only for matches that need them (see oddsFill.js).
// The Actor is billed per request ($1 / 1000 + Apify platform usage), so every limit below is about spending only when needed.
const num = (v, def, min = -Infinity, max = Infinity) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const flag = (v, def) => (v == null || String(v).trim() === '' ? def : !/^(0|false|no|off)$/i.test(String(v).trim()));

export function xbetConfig(env = process.env) {
  // Same Apify account token as 365Scores unless a separate one is given.
  const token = String(env.APIFY_1XBET_TOKEN || env.APIFY_365SCORES_TOKEN || '').trim();
  return {
    token,
    hasToken: token.length > 0,
    tokenEnvName: 'APIFY_1XBET_TOKEN (or APIFY_365SCORES_TOKEN)',
    enabledByEnv: flag(env.XBET_ODDS_FILL, false), // OFF until switched on: it costs money
    baseUrl: String(env.XBET_BASE_URL || 'https://superapis--1xbet.apify.actor').replace(/\/+$/, ''),
    lang: String(env.XBET_LANG || 'en'),
    sportId: 1,
    // HTTP (same meaning as the 365Scores ones)
    timeoutMs: num(env.XBET_TIMEOUT_MS, 30000, 3000, 120000),
    maxRetries: num(env.XBET_MAX_RETRIES, 2, 0, 6),
    retryBaseMs: num(env.XBET_RETRY_BASE_MS, 1000, 100, 30000),
    maxPerMinute: num(env.XBET_MAX_RPM, 30, 1, 600),
    maxConcurrency: num(env.XBET_MAX_CONCURRENCY, 2, 1, 8),
    dailyMax: num(env.XBET_DAILY_MAX, 150, 1), // ~ $0.15/day: inside the $5/month free Apify credit
    breakerThreshold: 5,
    breakerCooldownMs: 120000,
    cacheMaxEntries: 300,
    // Which matches are "needed"
    horizonHours: num(env.XBET_HORIZON_HOURS, 30, 1, 120), // kick-off within this many hours
    demandTtlMin: num(env.XBET_DEMAND_TTL_MIN, 60, 5, 1440), // a match someone opened counts as needed for this long
    leagues: String(env.XBET_LEAGUES || '').split(',').map((s) => s.trim()).filter(Boolean), // always covered (league keys)
    // Refresh pacing (pre-match only: corner / card markets are closed in play by marketRules)
    refreshMin: num(env.XBET_REFRESH_MIN, 30, 5, 720), // normal refresh of a match's odds
    refreshNearMin: num(env.XBET_REFRESH_NEAR_MIN, 10, 3, 120), // in the last 2 hours before kick-off
    oddsPerCycle: num(env.XBET_ODDS_PER_CYCLE, 8, 1, 50),
    intervalMs: num(env.XBET_INTERVAL_MS, 120000, 30000),
    kickoffToleranceMin: num(env.XBET_KICKOFF_TOLERANCE_MIN, 15, 1, 120),
  };
}
