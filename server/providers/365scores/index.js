// 365Scores provider -- public surface used by server.js and the admin routes.
import pool from '../../db.js';
import { getScores365Client } from './client.js';
import { getScores365Sync } from './sync.js';
import { scores365Config } from './config.js';
import { compareMatch } from './verify.js';
import { normalizeMatchDetails } from './normalize.js';
import { upsertMatches, insertEvents } from './store.js';

export { describeEndpoints } from './endpoints.js';
export { getScores365Client } from './client.js';
export { getScores365Sync } from './sync.js';

export function startScores365() { return getScores365Sync().start(); }
export async function stopScores365(opts) { return getScores365Sync().stop(opts); }

export function providerHealth({ cfg, enabled, sync, client, now = Date.now() }) {
  if (!cfg.hasToken) return { level: 'unconfigured', message: 'APIFY_365SCORES_TOKEN is not set' };
  if (!enabled) return { level: 'disabled', message: 'Synchronisation is switched off' };
  if (client.breakerOpen) return { level: 'down', message: 'Paused after repeated provider failures (circuit breaker)' };
  if (client.usedToday >= client.dailyMax) return { level: 'down', message: 'Daily request budget used up' };
  if (sync.consecutiveErrors >= 3) return { level: 'down', message: `Last ${sync.consecutiveErrors} sync cycles failed` };
  if (!sync.lastSuccessAt) return { level: 'starting', message: 'No successful sync yet' };
  if (sync.lastErrorAt && now - sync.lastErrorAt < 5 * 60000) return { level: 'degraded', message: 'A recent sync cycle failed' };
  if (now - sync.lastSuccessAt > 30 * 60000) return { level: 'degraded', message: 'No successful sync for 30+ minutes' };
  return { level: 'ok', message: 'Healthy' };
}

export async function getScores365Status() {
  const cfg = scores365Config();
  const sync = getScores365Sync();
  const client = getScores365Client().snapshot();
  const settingEnabled = await sync.settingEnabled();
  const enabled = cfg.hasToken && cfg.syncEnabledByEnv && settingEnabled;
  let db = null;
  try {
    const [m, l, e] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS total,
                         COUNT(*) FILTER (WHERE status_kind IN ('LIVE','HALFTIME','EXTRA_TIME','PENALTIES'))::int AS live,
                         COUNT(*) FILTER (WHERE status_kind IN ('FINISHED','FINISHED_AET','FINISHED_PEN'))::int AS finished,
                         MAX(updated_at) AS last_write FROM scores365_matches`),
      pool.query('SELECT state, COUNT(*)::int AS n FROM scores365_links GROUP BY state'),
      pool.query('SELECT COUNT(*)::int AS n FROM scores365_events'),
    ]);
    db = {
      storedMatches: m.rows[0].total, storedLive: m.rows[0].live, storedFinished: m.rows[0].finished, lastWriteAt: m.rows[0].last_write ? Number(m.rows[0].last_write) : null,
      links: Object.fromEntries(l.rows.map((r) => [r.state, r.n])), events: e.rows[0].n,
    };
  } catch (err) {
    db = { error: err.message };
  }
  const st = sync.state;
  return {
    configured: cfg.hasToken,
    enabled, envEnabled: cfg.syncEnabledByEnv, settingEnabled,
    running: !sync.stopped, busy: Boolean(sync.busy),
    health: providerHealth({ cfg, enabled, sync: st, client }),
    lastSyncAt: st.lastSyncAt, lastSuccessAt: st.lastSuccessAt, lastErrorAt: st.lastErrorAt, lastError: st.lastError, lastSkip: st.lastSkip,
    nextRunAt: st.nextRunAt, consecutiveErrors: st.consecutiveErrors,
    liveMatchesRetrieved: st.liveMatchesRetrieved, listMatchesRetrieved: st.listMatchesRetrieved,
    matchesSynchronized: db && db.links ? (db.links.AUTO || 0) + (db.links.MANUAL || 0) : null,
    lastCycle: st.lastCycle, totals: st.totals, lastShape: st.lastShape, lastConflicts: st.lastConflicts,
    proposals: st.lastProposals || [], ambiguous: st.lastAmbiguous || [],
    requests: {
      total: client.requests, successes: client.successes, failures: client.failures, retries: client.retries, timeouts: client.timeouts,
      rateLimited: client.rateLimited, budgetRefusals: client.budgetRefusals, breakerRefusals: client.breakerRefusals,
      byStatus: client.byStatus, byEndpoint: client.byEndpoint, avgLatencyMs: client.avgLatencyMs,
      lastSuccessAt: client.lastSuccessAt, lastErrorAt: client.lastErrorAt, lastError: client.lastError,
    },
    rateLimit: {
      usedToday: client.usedToday, dailyMax: client.dailyMax, inLastMinute: client.inLastMinute, maxPerMinute: client.maxPerMinute,
      active: client.active, maxConcurrency: client.maxConcurrency, breakerOpen: client.breakerOpen, breakerOpenUntil: client.breakerOpenUntil,
      providerHeaders: client.lastRateLimit, // whatever rate-limit headers the Actor sent last (none documented)
    },
    cache: client.cache,
    memory: sync.memory(),
    config: {
      baseUrl: cfg.baseUrl, langId: cfg.langId, timezone: cfg.timezone, sportId: cfg.sportId, liveIntervalMs: cfg.liveIntervalMs, idleIntervalMs: cfg.idleIntervalMs,
      detailsPerCycle: cfg.detailsPerCycle, kickoffToleranceMin: cfg.kickoffToleranceMin, autoLinkMinConfidence: cfg.autoLinkMinConfidence, timeoutMs: cfg.timeoutMs, maxRetries: cfg.maxRetries,
    },
  };
}

// Connection test: one cheap, uncached call (/v1/languages, no parameters). Billed as one request.
export async function testScores365Connection() {
  const started = Date.now();
  try {
    const { data } = await getScores365Client().call('general.languages', {}, { bypassCache: true });
    const size = Array.isArray(data) ? data.length : data && typeof data === 'object' ? Object.keys(data).length : 0;
    return { ok: true, durationMs: Date.now() - started, responseType: Array.isArray(data) ? 'array' : typeof data, topLevelSize: size };
  } catch (err) {
    return { ok: false, durationMs: Date.now() - started, code: err.code || null, status: err.status || null, error: err.message };
  }
}

const VERIFY_SQL = `
  SELECT m.id, m.league, m.home_team, m.away_team, m.start_time, m.status, m.result_home, m.result_away,
         m.live_home_score, m.live_away_score, m.settled_at, COUNT(bs.id)::int AS open_legs,
         l.external_id, l.state AS link_state, l.method AS link_method, l.confidence AS link_confidence,
         s.status_kind, s.status_source, s.status_text, s.minute, s.home_score, s.away_score, s.home_penalties, s.away_penalties,
         s.updated_at, s.details_synced_at, s.list_seen_at, s.home_team AS p_home, s.away_team AS p_away, s.start_time AS p_start, s.competition_name AS p_competition
    FROM matches_cache m
    JOIN bet_selections bs ON bs.match_id = m.id AND bs.status = 'PENDING'
    LEFT JOIN scores365_links l ON l.match_id = m.id AND l.state IN ('AUTO','MANUAL')
    LEFT JOIN scores365_matches s ON s.external_id = l.external_id
   WHERE ($1 = '' OR lower(m.home_team) LIKE '%' || $1 || '%' OR lower(m.away_team) LIKE '%' || $1 || '%' OR m.id = $1)
   GROUP BY m.id, l.match_id, s.external_id
   ORDER BY m.start_time DESC
   LIMIT $2`;

export function verificationRow(r, now = Date.now()) {
  const linked = r.external_id != null;
  const cmp = linked ? compareMatch(r, r.status_kind ? r : null, { now }) : { verdict: 'NO_LINK', actionable: false, message: 'Not linked to a 365Scores match' };
  return {
    matchId: r.id, match: r.home_team + ' v ' + r.away_team, league: r.league, kickoff: r.start_time, openLegs: r.open_legs,
    link: linked ? { externalId: Number(r.external_id), state: r.link_state, method: r.link_method, confidence: r.link_confidence, providerMatch: r.p_home ? r.p_home + ' v ' + r.p_away : null, providerKickoff: r.p_start || null, competition: r.p_competition || null } : null,
    ...cmp,
  };
}

// Matches with open tickets, each with the 365Scores verdict. Read-only.
export async function listVerifications({ q = '', limit = 60, now = Date.now() } = {}) {
  const { rows } = await pool.query(VERIFY_SQL, [String(q || '').trim().toLowerCase(), Math.min(200, Math.max(1, Number(limit) || 60))]);
  return rows.map((r) => verificationRow(r, now));
}

// Fresh (uncached) read of one linked match, stored, then compared. Still verification only: nothing is settled.
export async function verifyMatchNow(matchId, { now = Date.now() } = {}) {
  const { rows: lk } = await pool.query("SELECT external_id FROM scores365_links WHERE match_id = $1 AND state IN ('AUTO','MANUAL')", [matchId]);
  if (!lk.length) return { ok: false, error: 'match is not linked to a 365Scores match' };
  const externalId = Number(lk[0].external_id);
  const { data } = await getScores365Client().call('match.details', { matchId: externalId }, { bypassCache: true });
  const det = normalizeMatchDetails(data);
  let eventsAdded = 0;
  if (det.match && det.match.externalId === externalId) {
    await upsertMatches([det.match], { now, source: 'details' });
    eventsAdded = await insertEvents(externalId, det.events, { now });
  }
  const rows = await listVerifications({ q: matchId, limit: 1, now });
  return { ok: true, externalId, parsed: Boolean(det.match), shape: det.shape, eventsAdded, verification: rows[0] || null };
}

// Compact 365Scores view for settle-diagnose (additive field; never throws into the caller).
export async function scores365ForMatches(matchIds, now = Date.now()) {
  const out = new Map();
  if (!matchIds.length) return out;
  try {
    const { rows } = await pool.query(
      `SELECT l.match_id, l.external_id, l.state, s.* FROM scores365_links l
         LEFT JOIN scores365_matches s ON s.external_id = l.external_id
        WHERE l.match_id = ANY($1::text[]) AND l.state IN ('AUTO','MANUAL')`, [matchIds]);
    const { rows: internal } = await pool.query('SELECT id, status, result_home, result_away, live_home_score, live_away_score FROM matches_cache WHERE id = ANY($1::text[])', [matchIds]);
    const byId = new Map(internal.map((r) => [r.id, r]));
    for (const r of rows) {
      const cmp = compareMatch(byId.get(r.match_id) || {}, r.status_kind ? r : null, { now });
      out.set(r.match_id, { externalId: Number(r.external_id), link: r.state, verdict: cmp.verdict, message: cmp.message, provider: cmp.provider || null, strength: cmp.strength || null, dataAgeMin: cmp.dataAgeMin ?? null });
    }
  } catch { /* tables missing (migration not run) or DB hiccup: settle-diagnose works exactly as before */ }
  return out;
}
