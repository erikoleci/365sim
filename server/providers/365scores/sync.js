// 365Scores live synchronisation service.
//
// Each cycle (never two at once: an in-process guard + a PostgreSQL advisory lock, so a second container or a restart overlap
// cannot double-sync):
//   1. match list of today (and yesterday shortly after midnight, plus the days of still-open tickets) -> scores365_matches;
//   2. link new internal matches to 365Scores matches (matcher.js) -> scores365_links (+ learned team / competition ids);
//   3. match details (score, status, incidents) for linked matches that matter: open tickets first, then live ones; only when
//      something can have changed (score changed, just finished, or 10 quiet minutes) -> scores365_matches + scores365_events;
//   4. statistics for linked live matches with open tickets, lineups once around kick-off.
// Requests are bounded by the client (per-minute window, concurrency, daily budget, breaker) and by per-cycle caps here.
// It writes ONLY the scores365_* tables: matches_cache, match_events, live_statistics and every betting table are untouched.
import pool from '../../db.js';
import { getScores365Client } from './client.js';
import { scores365Config } from './config.js';
import { normalizeMatchList, normalizeMatchDetails, compactJson, LIVE_KINDS, FINISHED_KINDS, TERMINAL_KINDS } from './normalize.js';
import { upsertMatches, insertEvents, saveJsonColumn, loadLinks, saveAutoLink, learnIdentifiers, loadIdentifierMaps, cleanupOld } from './store.js';
import { matchRows } from './matcher.js';
import { normTeam } from '../../fixtureDedupe.js';

const SETTING_KEY = 'scores365_sync_enabled';
const LEASE_KEY = 'scores365_sync_lease';
const LEASE_MS = 5 * 60000;
const OWNER = 'p' + process.pid + '-' + Math.random().toString(36).slice(2, 10);

// Cross-process "only one sync at a time": a short lease row in kv_store (taken atomically, expires by itself if a process dies
// mid-cycle). Unlike a session advisory lock it does not keep a pool connection busy for the whole cycle.
export async function acquireLease(db, now = Date.now(), owner = OWNER, ms = LEASE_MS) {
  const value = JSON.stringify({ owner, until: now + ms });
  const r = await db.query(
    `INSERT INTO kv_store (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
     WHERE (kv_store.value::json->>'until')::bigint < $3 OR kv_store.value::json->>'owner' = $4
     RETURNING key`,
    [LEASE_KEY, value, now, owner]
  );
  return (r.rowCount || 0) > 0;
}
export async function releaseLease(db, owner = OWNER) {
  await db.query("DELETE FROM kv_store WHERE key = $1 AND value::json->>'owner' = $2", [LEASE_KEY, owner]);
}

export function localDate(ms, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}
function localHour(ms, timeZone) {
  try { return Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hour12: false }).format(new Date(ms))) % 24; } catch { return new Date(ms).getUTCHours(); }
}

// When are details worth a (billed) request? Same idea as apiFootball.shouldFetchEvents.
export function shouldFetchDetails({ kind, scoreNow, prevScore, lastAt, now, hasTickets, finishedConfirmed, minGapMs = 120000 }) {
  if (lastAt && now - lastAt < minGapMs) return false;
  if (FINISHED_KINDS.has(kind)) return !finishedConfirmed; // once, to confirm the final with the details endpoint
  if (!LIVE_KINDS.has(kind)) return hasTickets && !lastAt && kind !== 'SCHEDULED' && kind !== 'DELAYED'; // postponed/unknown with tickets: one look
  if (prevScore === undefined) return true;
  if (prevScore !== scoreNow) return true; // a goal (or a correction) since last time
  return now - (lastAt || 0) >= 10 * 60000; // quiet match: every 10 minutes (cards, incidents)
}

class Scores365Sync {
  constructor() {
    this.timer = null;
    this.stopped = true;
    this.busy = null; // promise of the running cycle
    this.settingCache = { at: 0, value: null };
    this.lastDetailsAt = new Map();
    this.lastScore = new Map();
    this.lastStatsAt = new Map();
    this.lineupTries = new Map();
    this.finishedConfirmed = new Set();
    this.state = {
      startedAt: null, lastSyncAt: null, lastSuccessAt: null, lastErrorAt: null, lastError: null, consecutiveErrors: 0,
      lastCycle: null, lastSkip: null, nextRunAt: null, lastCleanupAt: 0,
      totals: { cycles: 0, matchesUpserted: 0, linksCreated: 0, detailsFetched: 0, eventsAdded: 0, statsSaved: 0, lineupsSaved: 0, conflicts: 0 },
      liveMatchesRetrieved: 0, listMatchesRetrieved: 0, lastShape: null, lastConflicts: [],
    };
  }

  cfg() { return scores365Config(); }

  async settingEnabled() {
    const now = Date.now();
    if (now - this.settingCache.at < 30000 && this.settingCache.value !== null) return this.settingCache.value;
    try {
      const { rows } = await pool.query('SELECT value FROM kv_store WHERE key = $1', [SETTING_KEY]);
      this.settingCache = { at: now, value: rows[0] ? rows[0].value !== 'false' : true };
    } catch {
      this.settingCache = { at: now, value: this.settingCache.value ?? true };
    }
    return this.settingCache.value;
  }

  async setEnabled(enabled) {
    await pool.query('INSERT INTO kv_store (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [SETTING_KEY, enabled ? 'true' : 'false']);
    this.settingCache = { at: Date.now(), value: Boolean(enabled) };
    if (enabled && !this.stopped) this.schedule(2000);
    return Boolean(enabled);
  }

  async isEnabled() {
    const cfg = this.cfg();
    return cfg.hasToken && cfg.syncEnabledByEnv && (await this.settingEnabled());
  }

  start() {
    const cfg = this.cfg();
    if (!cfg.hasToken) { console.log('[365scores] APIFY_365SCORES_TOKEN not set -- 365Scores provider off'); return false; }
    if (!this.stopped) return true;
    this.stopped = false;
    getScores365Client().revive();
    this.state.startedAt = Date.now();
    this.schedule(25000); // after boot work (migrations, imports) has settled
    console.log(`[365scores] provider on (verification/data-recovery only), live every ${cfg.liveIntervalMs}ms, idle every ${cfg.idleIntervalMs}ms, budget ${cfg.dailyMax} requests/day`);
    return true;
  }

  schedule(ms) {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.state.nextRunAt = Date.now() + ms;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.run({ reason: 'timer' }).catch(() => {}).finally(() => { if (!this.stopped && !this.timer) this.schedule(this.nextInterval()); });
    }, ms);
    if (this.timer.unref) this.timer.unref();
  }

  nextInterval() {
    const cfg = this.cfg();
    const c = this.state.lastCycle;
    const busyDay = c && (c.internalLive > 0 || c.linkedLive > 0 || c.openTicketMatches > 0);
    if (this.state.consecutiveErrors >= 3) return Math.min(cfg.idleIntervalMs, cfg.liveIntervalMs * 2 ** Math.min(4, this.state.consecutiveErrors - 2));
    return busyDay ? cfg.liveIntervalMs : cfg.idleIntervalMs;
  }

  async stop({ timeoutMs = 5000 } = {}) {
    this.stopped = true;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.state.nextRunAt = null;
    getScores365Client().abortAll();
    if (this.busy) await Promise.race([this.busy.catch(() => {}), new Promise((r) => setTimeout(r, timeoutMs).unref?.())]);
  }

  // Public entry: one cycle, unless one is already running (then that one's result is returned).
  async run({ reason = 'manual', refreshLive = false, force = false } = {}) {
    if (this.busy) return { skipped: 'a sync cycle is already running' };
    if (!force && !(await this.isEnabled())) {
      this.state.lastSkip = { at: Date.now(), reason: 'disabled' };
      return { skipped: 'disabled' };
    }
    this.busy = this.cycle({ reason, refreshLive }).finally(() => { this.busy = null; });
    return this.busy;
  }

  async cycle({ reason, refreshLive }) {
    const started = Date.now();
    this.state.lastSyncAt = started;
    let locked = false;
    try {
      locked = await acquireLease(pool, started);
      if (!locked) {
        this.state.lastSkip = { at: started, reason: 'another process holds the 365Scores sync lease' };
        return { skipped: 'locked by another process' };
      }
      const result = await this.work({ reason, refreshLive, started });
      this.state.lastSuccessAt = Date.now();
      this.state.consecutiveErrors = 0;
      this.state.lastCycle = result;
      this.state.totals.cycles++;
      if (result.linksCreated || result.eventsAdded || result.conflicts) console.log('[365scores] ' + JSON.stringify({ reason, ...result, listShape: undefined }));
      return result;
    } catch (err) {
      this.state.lastErrorAt = Date.now();
      this.state.lastError = { message: String(err && err.message || err).slice(0, 300), code: err && err.code || null };
      this.state.consecutiveErrors++;
      if (err && err.code !== 'ABORTED') console.error('[365scores] sync cycle failed:', this.state.lastError.message);
      return { error: this.state.lastError };
    } finally {
      if (locked) await releaseLease(pool).catch(() => {});
    }
  }

  async work({ refreshLive, started }) {
    const cfg = this.cfg();
    const api = getScores365Client();
    const now = started;
    const out = { at: now, dates: [], listMatches: 0, providerLive: 0, upserted: 0, unchanged: 0, conflicts: 0, internalRows: 0, internalLive: 0,
      linksCreated: 0, linksKept: 0, proposals: 0, ambiguous: 0, linkedLive: 0, openTicketMatches: 0, detailsFetched: 0, eventsAdded: 0, statsSaved: 0, lineupsSaved: 0, errors: [] };

    // Open tickets: which internal matches carry money (they get priority for every billed request).
    const { rows: openRows } = await pool.query("SELECT DISTINCT match_id FROM bet_selections WHERE status = 'PENDING'");
    const openTickets = new Set(openRows.map((r) => r.match_id));

    const { rows: internal } = await pool.query(
      `SELECT id, league, home_team, away_team, start_time, status, result_home, result_away, live_home_score, live_away_score
         FROM matches_cache
        WHERE start_time::timestamptz BETWEEN $1::timestamptz AND $2::timestamptz
          AND status IN ('UPCOMING', 'LIVE', 'FINISHED')`,
      [new Date(now - 36 * 3600000).toISOString(), new Date(now + 24 * 3600000).toISOString()]
    );
    out.internalRows = internal.length;
    out.internalLive = internal.filter((r) => r.status === 'LIVE').length;
    out.openTicketMatches = internal.filter((r) => openTickets.has(r.id)).length;

    // Days to read: today; yesterday until 04:00 local (late kick-offs); the day of any match that still has an open ticket
    // and no result (that is what the stuck-ticket diagnosis needs).
    const dates = new Set([localDate(now, cfg.timezone)]);
    if (localHour(now, cfg.timezone) < 4) dates.add(localDate(now - 86400000, cfg.timezone));
    for (const r of internal) {
      if (openTickets.has(r.id) && r.result_home == null && Date.parse(r.start_time) < now) dates.add(localDate(Date.parse(r.start_time), cfg.timezone));
    }
    out.dates = [...dates].sort();

    const today = localDate(now, cfg.timezone);
    const games = [];
    for (const date of out.dates) {
      try {
        const { data } = await api.call('match.list', { date, sportId: cfg.sportId }, { bypassCache: refreshLive && date === today });
        const { matches, shape } = normalizeMatchList(data);
        if (date === today) this.state.lastShape = { at: now, ...shape, sample: matches[0] ? matches[0].shape : null };
        games.push(...matches);
      } catch (err) {
        out.errors.push({ step: 'match.list', date, message: err.message, code: err.code || null });
        if (date === today) throw err; // without today's list the cycle has nothing to work with
      }
    }
    const uniq = new Map(games.map((g) => [g.externalId, g]));
    const list = [...uniq.values()];
    out.listMatches = list.length;
    out.providerLive = list.filter((g) => LIVE_KINDS.has(g.statusKind)).length;
    this.state.listMatchesRetrieved = out.listMatches;
    this.state.liveMatchesRetrieved = out.providerLive;

    const up = await upsertMatches(list, { now, source: 'list' });
    out.upserted = up.inserted + up.updated;
    out.unchanged = up.unchanged;
    out.conflicts = up.conflicts.length;
    if (up.conflicts.length) this.state.lastConflicts = up.conflicts.slice(0, 20).map((c) => ({ ...c, at: now }));
    this.state.totals.matchesUpserted += out.upserted;
    this.state.totals.conflicts += out.conflicts;

    // ---- identification
    const links = await loadLinks();
    const maps = await loadIdentifierMaps();
    const m = matchRows(internal, list, links, { teamMap: maps.teamMap, compMap: maps.compMap, toleranceMin: cfg.kickoffToleranceMin, minConfidence: cfg.autoLinkMinConfidence });
    const gameById = new Map(list.map((g) => [g.externalId, g]));
    const rowById = new Map(internal.map((r) => [r.id, r]));
    for (const l of m.linked) {
      if (await saveAutoLink(l, { now })) {
        out.linksCreated++;
        // Learn ids only from very strong links (kick-off within 5 min + exact names, or id / competition evidence).
        const g = gameById.get(l.externalId), r = rowById.get(l.matchId);
        if (g && r && l.confidence >= 0.85) {
          await learnIdentifiers({ league: r.league, competitionId: g.competitionId, homeTeamId: g.homeTeamId, homeNorm: normTeam(r.home_team), awayTeamId: g.awayTeamId, awayNorm: normTeam(r.away_team) }, { now }).catch(() => {});
        }
      }
    }
    out.linksKept = m.kept.length;
    out.proposals = m.proposals.length;
    out.ambiguous = m.ambiguous.length;
    this.state.lastProposals = m.proposals.slice(0, 50);
    this.state.lastAmbiguous = m.ambiguous.slice(0, 50);
    this.state.totals.linksCreated += out.linksCreated;

    // ---- per-match enrichment for linked matches (budgeted)
    const allLinks = [...m.kept.map((k) => ({ matchId: k.matchId, externalId: k.externalId })), ...m.linked.map((l) => ({ matchId: l.matchId, externalId: l.externalId }))];
    const linkedExt = new Map(); // external id -> { hasTickets }
    for (const l of allLinks) {
      const prev = linkedExt.get(l.externalId);
      linkedExt.set(l.externalId, { hasTickets: Boolean((prev && prev.hasTickets) || openTickets.has(l.matchId)) });
    }
    out.linkedLive = [...linkedExt.keys()].filter((id) => { const g = gameById.get(id); return g && LIVE_KINDS.has(g.statusKind); }).length;
    const budgetOk = () => { const s = api.snapshot(); return s.usedToday < s.dailyMax * 0.85; };

    const detailQueue = [...linkedExt.entries()]
      .map(([id, info]) => ({ id, info, g: gameById.get(id) }))
      .filter((x) => x.g)
      .filter((x) => shouldFetchDetails({
        kind: x.g.statusKind, scoreNow: (x.g.homeScore ?? '-') + '-' + (x.g.awayScore ?? '-'), prevScore: this.lastScore.get(x.id),
        lastAt: this.lastDetailsAt.get(x.id), now, hasTickets: x.info.hasTickets, finishedConfirmed: this.finishedConfirmed.has(x.id), minGapMs: cfg.detailsMinGapMs,
      }))
      .sort((a, b) => Number(b.info.hasTickets) - Number(a.info.hasTickets) || Number(LIVE_KINDS.has(b.g.statusKind)) - Number(LIVE_KINDS.has(a.g.statusKind)))
      .slice(0, cfg.detailsPerCycle);
    for (const x of detailQueue) {
      if (!budgetOk() && !x.info.hasTickets) break;
      try {
        const { data } = await api.call('match.details', { matchId: x.id }, { bypassCache: true });
        const det = normalizeMatchDetails(data);
        this.lastDetailsAt.set(x.id, now);
        this.lastScore.set(x.id, (x.g.homeScore ?? '-') + '-' + (x.g.awayScore ?? '-'));
        out.detailsFetched++;
        if (det.match && det.match.externalId === x.id) {
          await upsertMatches([det.match], { now, source: 'details' });
          if (FINISHED_KINDS.has(det.match.statusKind)) this.finishedConfirmed.add(x.id);
          if (det.events.length) out.eventsAdded += await insertEvents(x.id, det.events, { now });
        }
      } catch (err) {
        out.errors.push({ step: 'match.details', matchId: x.id, message: err.message, code: err.code || null });
        if (err.code === 'BUDGET_EXHAUSTED' || err.code === 'BREAKER_OPEN' || err.code === 'ABORTED') break;
      }
    }

    // Statistics: linked live matches with open tickets, at most every statsMinGapMs each.
    for (const [id, info] of linkedExt) {
      const g = gameById.get(id);
      if (!g || !LIVE_KINDS.has(g.statusKind) || !info.hasTickets || !budgetOk()) continue;
      if (now - (this.lastStatsAt.get(id) || 0) < cfg.statsMinGapMs) continue;
      try {
        const { data } = await api.call('match.stats', { matchId: id });
        this.lastStatsAt.set(id, now);
        if (await saveJsonColumn(id, 'stats_json', compactJson(data), { now })) out.statsSaved++;
      } catch (err) {
        out.errors.push({ step: 'match.stats', matchId: id, message: err.message, code: err.code || null });
        if (err.code === 'BUDGET_EXHAUSTED' || err.code === 'BREAKER_OPEN' || err.code === 'ABORTED') break;
      }
    }

    // Lineups: once, in the window before kick-off or once live (365Scores usually publishes ~1 h before). Two tries max.
    for (const [id] of linkedExt) {
      const g = gameById.get(id);
      if (!g || !budgetOk() || TERMINAL_KINDS.has(g.statusKind)) continue;
      const tries = this.lineupTries.get(id) || { n: 0, at: 0, done: false };
      if (tries.done || tries.n >= 2 || now - tries.at < 15 * 60000) continue;
      const minsToKickoff = (Date.parse(g.startTime) - now) / 60000;
      if (!(LIVE_KINDS.has(g.statusKind) || (minsToKickoff <= cfg.lineupsWindowMin && minsToKickoff >= -5))) continue;
      if (g.hasLineups === false) continue;
      try {
        const { data } = await api.call('match.lineups', { matchId: id });
        const json = compactJson(data);
        const empty = !json || json === '{}' || json === '[]' || json === 'null';
        this.lineupTries.set(id, { n: tries.n + 1, at: now, done: !empty });
        if (!empty && (await saveJsonColumn(id, 'lineups_json', json, { now }))) out.lineupsSaved++;
      } catch (err) {
        this.lineupTries.set(id, { n: tries.n + 1, at: now, done: false });
        out.errors.push({ step: 'match.lineups', matchId: id, message: err.message, code: err.code || null });
        if (err.code === 'BUDGET_EXHAUSTED' || err.code === 'BREAKER_OPEN' || err.code === 'ABORTED') break;
      }
    }

    this.state.totals.detailsFetched += out.detailsFetched;
    this.state.totals.eventsAdded += out.eventsAdded;
    this.state.totals.statsSaved += out.statsSaved;
    this.state.totals.lineupsSaved += out.lineupsSaved;
    this.prune(now);
    if (now - this.state.lastCleanupAt > 6 * 3600000) {
      this.state.lastCleanupAt = now;
      cleanupOld({ retentionDays: cfg.retentionDays, now }).catch((err) => console.error('[365scores] cleanup failed:', err.message));
    }
    out.durationMs = Date.now() - started;
    if (out.errors.length > 10) out.errors = out.errors.slice(0, 10);
    return out;
  }

  // Bounded memory: per-match bookkeeping older than two days is dropped.
  prune(now) {
    const old = now - 2 * 86400000;
    for (const map of [this.lastDetailsAt, this.lastStatsAt]) for (const [k, v] of map) if (v < old) { map.delete(k); this.lastScore.delete(k); }
    for (const [k, v] of this.lineupTries) if (v.at < old) this.lineupTries.delete(k);
    if (this.finishedConfirmed.size > 5000) this.finishedConfirmed.clear();
    if (this.lastScore.size > 5000) this.lastScore.clear();
  }

  memory() {
    return { lastDetailsAt: this.lastDetailsAt.size, lastScore: this.lastScore.size, lastStatsAt: this.lastStatsAt.size, lineupTries: this.lineupTries.size, finishedConfirmed: this.finishedConfirmed.size };
  }
}

let shared = null;
export function getScores365Sync() {
  if (!shared) shared = new Scores365Sync();
  return shared;
}
export const __newSyncForTests = () => new Scores365Sync();
