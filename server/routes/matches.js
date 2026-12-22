import { reconcileEvents } from '../eventReconcile.js';
import express from 'express';
import { gzip as gzipCb } from 'zlib';
import { promisify } from 'util';
import { queryWithRetry } from '../db.js';
import { mapEventToMatch } from '../oddsUtils.js';
import { trimDeltaForRequest, trimBody, trimOdds } from '../oddsTrim.js';
import { ensureLondon365Import, getLondon365LeagueNames, getLondon365LeagueMeta } from '../london365.js';
import { wrap } from '../asyncHandler.js';
import { dedupeMatches, sameTeam } from '../fixtureDedupe.js';
import { buildLiveStatistics } from '../liveDetail.js';
import { summarizeLiveHealth } from '../liveHealth.js';
import { fetchMatchRowsPrioritized, PAGE_SIZE } from '../matchRows.js';
import { readLiveCorners, readLiveCards } from '../matchSettlement.js';
import { getChangesSince } from '../matchChanges.js';
import { getLatestLiveTick } from '../london365GameDetails.js';
import { overlayLiveTick } from '../liveOverlay.js';
import { liveSourceIdFor, eventSourceIdFor } from '../liveTwin.js';
import { noteXbetDemand } from '../providers/1xbet/oddsFill.js';
import { loadShootout } from '../shootoutStore.js';

const router = express.Router();

// Evidence for "same fixture under two provider ids": logged once per id-set so
// the server log shows exactly which ids were merged and which one fed live data.
const mergeLogged = new Set();
function logMerge(ids, keptId, liveSourceId) {
  const key = ids.slice().sort().join('+');
  if (mergeLogged.has(key)) return;
  if (mergeLogged.size > 2000) mergeLogged.clear();
  mergeLogged.add(key);
  console.warn('[matches] same fixture under several ids: ' + ids.join(', ') + ' -> kept ' + keptId + (liveSourceId ? ' (live data from ' + liveSourceId + ')' : ''));
}

// LondonPro365 is the sole match/odds source. Every request kicks a
// throttled background import (ensureLondon365Import no-ops if one already
// ran recently or is in progress — see LONDON365_IMPORT_THROTTLE_MS) and
// then serves whatever's currently cached, so the response is always fast
// regardless of import progress.
//
// Response cache: the DB query + dedupeMatches() (fuzzy team-name matching,
// O(n) per existing time-window group) together cost 100-200ms of pure
// synchronous CPU time with a realistic few-thousand-match, same-kickoff-
// time-cluster load (measured) — and because Node is single-threaded, that
// time fully blocks EVERY other request (other phones' /api/matches calls,
// live WebSocket broadcasts, logins) while it runs. Worse, it was being
// redone from scratch for every single client poll even though the
// underlying matches_cache data only actually changes when the throttled
// import runs. Caching the fully-computed response for a few seconds means
// many phones polling around the same time share one computation instead
// of each paying the full cost — this is the main lever for "many phones
// at once" responsiveness, bigger than micro-optimizing dedupeMatches
// itself. TTL is short enough that no one perceives stale data (live
// scores/odds flow separately over WebSocket in real time regardless).
const MATCHES_CACHE_TTL_MS = 8000;
// key -> { json, gz, computedAt }. The list is serialized and gzipped ONCE per refresh and the same bytes go to every
// visitor (no JSON.stringify + compression of a ~1 MB body per request), and only a few keys are ever kept, because the
// key comes from the ?league= parameter and must never be able to fill the memory.
const matchesResponseCache = new Map();
const MATCHES_CACHE_MAX_KEYS = 6;
const gzipAsync = promisify(gzipCb);

function storeMatchesEntry(cacheKey, entry) {
  matchesResponseCache.delete(cacheKey); // re-insert = newest
  matchesResponseCache.set(cacheKey, entry);
  while (matchesResponseCache.size > MATCHES_CACHE_MAX_KEYS) {
    const oldest = [...matchesResponseCache.keys()].find((k) => k !== '__all__');
    if (oldest === undefined) break;
    matchesResponseCache.delete(oldest);
  }
}

// Players of an admin with an odds trim get their own copy of the list (one per level, built once per refresh and kept on the entry).
async function trimmedVariant(entry, delta) {
  if (!entry.trimmed) entry.trimmed = new Map();
  let v = entry.trimmed.get(delta);
  if (!v) {
    v = (async () => {
      const json = JSON.stringify(trimBody(JSON.parse(entry.json), delta));
      let gz = null;
      try { gz = await gzipAsync(json, { level: 6 }); } catch { /* served uncompressed */ }
      return { json, gz };
    })();
    entry.trimmed.set(delta, v);
    v.catch(() => entry.trimmed.delete(delta));
  }
  return v;
}
async function sendMatchesEntry(req, res, entry) {
  res.setHeader('Vary', 'Accept-Encoding, Authorization');
  res.type('application/json');
  const delta = await trimDeltaForRequest(req);
  const src = delta ? await trimmedVariant(entry, delta) : entry;
  if (delta) res.setHeader('Cache-Control', 'private, no-store');
  if (src.gz && req.acceptsEncodings('gzip')) {
    res.setHeader('Content-Encoding', 'gzip');
    return res.send(src.gz);
  }
  return res.send(src.json);
}

export function getMatchesResponseCacheSize() {
  return matchesResponseCache.size;
}

// The LIST view (this file's `/` route) only ever shows the 1X2/"h2h"
// market per match — see components/MatchCard.tsx's h2hMarket lookup.
// Every OTHER one of the ~100 markets per match (correct score, handicaps,
// both-teams-to-score, per-half breakdowns, etc.) exists in raw_json purely
// for the full match-detail view (GET /:id below, unchanged, still
// SELECT *'s the complete raw_json for the one match being opened).
//
// raw_json itself is the dominant cost per row (avg ~9-30KB, measured) —
// pulling ALL of it for ALL ~900 in-window matches just to show a single
// 1X2 line per card in the list is most of what made the unfiltered query
// slow (11.5s measured even after paging fixed the earlier 503/timeout).
//
// Rather than transfer the full blob to Node and then throw most of it
// away (which is what mapEventToMatch already effectively does today,
// just client-side-in-Node instead of server-side-in-Postgres), this has
// Postgres itself strip every bookmaker's `markets` array down to only the
// entries with key = 'h2h' BEFORE the row leaves the database — using
// Postgres's own jsonb functions, not a rewrite of any odds/business logic
// in SQL. The resulting JSON string has the exact same shape mapEventToMatch
// already expects (top-level fields untouched, bookmakers[].markets[] just
// shorter), so mapEventToMatch/dedupeMatches/sorting/translation/suspended-
// price handling all run completely unchanged on it. A match with no h2h
// market simply ends up with an empty markets array for THIS list query
// (COALESCE to '[]', never NULL) -- exactly like a match with genuinely no
// h2h odds does today, and MatchCard already handles that (h2hMarket is
// `undefined`, no matchWinnerMarket rendered for that card).
const LIST_RAW_JSON_H2H_ONLY = `
  (
    jsonb_set(
      raw_json::jsonb,
      '{bookmakers}',
      COALESCE((
        SELECT jsonb_agg(
          jsonb_set(
            bm,
            '{markets}',
            COALESCE((
              SELECT jsonb_agg(mk)
              FROM jsonb_array_elements(bm->'markets') AS mk
              WHERE mk->>'key' = 'h2h'
            ), '[]'::jsonb)
          )
        )
        FROM jsonb_array_elements(raw_json::jsonb->'bookmakers') AS bm
      ), '[]'::jsonb)
    )
  )::text AS raw_json`;

const MATCH_COLUMNS_LIST = `id, league, league_id, country_id, home_team, away_team,
  start_time, status, ${LIST_RAW_JSON_H2H_ONLY}, live_home_score, live_away_score,
  live_minute, live_status, live_minute_updated_at, result_home, result_away`;

// ROOT CAUSE (measured 2026-09-17): the unfiltered branch below is the one
// the frontend ALWAYS hits — App.tsx's loadMatches() calls fetchMatches()
// with no `league` argument on every load/reconnect and does all
// league/live/search filtering client-side over the full list (see
// App.tsx comment above loadMatches). So this single query was trying to
// pull ~900 rows in one round trip, each carrying a full raw_json odds
// blob (the dominant cost per row) — confirmed by measurement to take
// >6s total once past a couple hundred rows, which is exactly
// queryWithRetry's per-attempt timeout (NOT Postgres's own 15s
// statement_timeout — the app was giving up on a query Postgres would
// have finished, well before LIMIT 4000 rows are ever reached).
// `LIMIT 100` "fixed" the timeout by silently dropping ~800 rows (whole
// leagues disappearing) — not acceptable.
//
// Fix: fetch the exact same bounded window (2 days back / 21 days
// forward, every league) but in several smaller LIMIT/OFFSET pages
// instead of one giant query, running a few pages concurrently. Every
// row in range is still returned — nothing is truncated — but no single
// DB round trip ever carries more than PAGE_SIZE rows of raw_json, so no
// single query gets anywhere near the timeout even though the total
// result set doesn't fit in one 6s window. Concurrency is capped well
// under the pool's `max: 6` (server/db.js) since this endpoint's queries
// share that pool with every other route, the live WebSocket sync loop,
// and the background London365 import.
const MATCHES_PAGE_HARD_CAP = Math.max(1, Number(process.env.MATCHES_PAGE_HARD_CAP) || 30); // pages of 200 rows (default 30 = 6000 rows); raise it in .env for no practical limit

async function fetchUpcomingMatchRowsPaged() {
  const { rows, truncated } = await fetchMatchRowsPrioritized(
    queryWithRetry, MATCH_COLUMNS_LIST, MATCHES_PAGE_HARD_CAP, Date.now(),
    (seg) => console.warn(`[matches] row cap reached (MATCHES_PAGE_HARD_CAP=${MATCHES_PAGE_HARD_CAP} pages x ${PAGE_SIZE} rows): segment "${seg}" and later ones were NOT read -- raise MATCHES_PAGE_HARD_CAP in .env`)
  );
  if (truncated) console.warn(`[matches] list is incomplete: ${rows.length} rows served`);
  return rows;
}

// The list is the heaviest query of the app. It is served from memory: a copy up to MAX_STALE (15 s) old is returned
// AT ONCE and refreshed in the background (one refresh at a time), and while people are using the app it is kept
// warm, so opening the page never waits for the database. Only a copy older than MAX_STALE (or none) is awaited.
// The full list is the heaviest query of the app (paged scans with the raw JSON of ~1000 rows). Refreshing it every few
// seconds used to starve every other request of database connections (match events, tickets, odds). So it is refreshed
// about once a minute; what must be fresh (minutes, scores, status, live odds) comes from GET /live (a few rows) and from
// the WebSocket, and the browser overlays those on top of the list (see useMatchesFeed).
// A copy up to 10 minutes old is still served AT ONCE (and refreshed in the background): nobody waits ~9 s for the rebuild after
// a quiet night. What must be fresh (minutes, scores, live odds) comes from GET /live and the WebSocket on top of it.
const MATCHES_MAX_STALE_MS = 10 * 60 * 1000;
const MATCHES_WARM_EVERY_MS = 15 * 1000;
const MATCHES_REQUEST_REFRESH_MIN_AGE_MS = 60 * 1000; // a request only starts a rebuild of a copy at least this old
const refreshesInFlight = new Map(); // key -> Promise<body>
let lastListRequestAt = 0;
let lastListLogAt = 0;

function refreshMatchesList(league) {
  const cacheKey = league || '__all__';
  const running = refreshesInFlight.get(cacheKey);
  if (running) return running;
  const job = (async () => {
    const t0 = Date.now();
    let rows;
    try {
      rows = league
        ? (await queryWithRetry(
            `SELECT ${MATCH_COLUMNS_LIST} FROM matches_cache WHERE league = $1 ORDER BY start_time ASC`,
            [league]
          )).rows
        : await fetchUpcomingMatchRowsPaged();
    } catch (err) {
      console.error(`[matches] list query failed after ${Date.now() - t0}ms: [${err && err.code}] ${err && err.message}`);
      // Better a slightly old list than an empty board: serve the last good response if we have one.
      throw err;
    }
    if (Date.now() - t0 > 3000) console.warn(`[matches] list query was slow: ${Date.now() - t0}ms for ${rows.length} row(s)`);
    if (Date.now() - lastListLogAt > 5 * 60 * 1000) { // not on every background refresh: that would fill the logs
      lastListLogAt = Date.now();
      console.log(`[matches] GET / -> ${rows.length} cached row(s)${league ? ` for league=${league}` : ''}`);
    }
    // One malformed row must never take the whole board down: skip it and say which one.
    const mapped = [];
    let n = 0;
    for (const r of rows) {
      if (++n % 100 === 0) await new Promise((resolve) => setImmediate(resolve)); // let the sockets and the health check breathe while ~2400 big rows are parsed
      try { mapped.push(mapEventToMatch(r)); } catch (err) { console.error(`[matches] skipped unreadable row ${r && r.id}: ${err && err.message}`); }
    }
    const body = { matches: dedupeMatches(mapped, logMerge), leagueNames: getLondon365LeagueNames(), leagueMeta: getLondon365LeagueMeta() };
    const json = JSON.stringify(body);
    let gz = null;
    try { gz = await gzipAsync(json, { level: 6 }); } catch { /* served uncompressed */ } // async: never blocks the live sockets
    const entry = { json, gz, computedAt: Date.now() };
    storeMatchesEntry(cacheKey, entry);
    return entry;
  })().finally(() => refreshesInFlight.delete(cacheKey));
  refreshesInFlight.set(cacheKey, job);
  return job;
}

router.get('/', wrap(async (req, res) => {
  ensureLondon365Import();
  lastListRequestAt = Date.now();
  const league = typeof req.query.league === 'string' ? req.query.league.slice(0, 200) : '';
  const cached = matchesResponseCache.get(league || '__all__');
  const age = cached ? Date.now() - cached.computedAt : Infinity;
  if (cached && age < MATCHES_CACHE_TTL_MS) return sendMatchesEntry(req, res, cached);
  if (cached && age < MATCHES_MAX_STALE_MS) {
    // A rebuild reads the raw JSON of ~2000 matches (6-8 s of database time). Started by EVERY request older than 8 s it kept the
    // database busy most of the time and starved the match page (markets, events). The warm loop below already refreshes it
    // every minute while people are on the site, and live data (clock, score, odds) comes from /live and the WebSocket.
    if (age >= MATCHES_REQUEST_REFRESH_MIN_AGE_MS) refreshMatchesList(league).catch(() => {});
    return sendMatchesEntry(req, res, cached);
  }
  try {
    return sendMatchesEntry(req, res, await refreshMatchesList(league));
  } catch (err) {
    // Better a slightly old list than an empty board: serve the last good response if we have one.
    if (cached) return sendMatchesEntry(req, res, cached);
    throw err;
  }
}));

// Warm copy for the first visitor after a (re)start, and kept fresh while somebody has asked for the list lately.
setTimeout(() => { refreshMatchesList('').catch((e) => { console.error('[matches] list refresh failed:', (e && e.message) || e); }); }, 3000).unref?.();
let lastWarmAt = 0;
setInterval(() => {
  const idle = Date.now() - lastListRequestAt;
  const entry = matchesResponseCache.get('__all__');
  const age = entry ? Date.now() - entry.computedAt : Infinity;
  // Never older than 8 min, even with nobody on the site, so the first visitor always gets a ready copy.
  const due = (idle < 5 * 60 * 1000 && age >= 60 * 1000) || (idle < 30 * 60 * 1000 && age >= 5 * 60 * 1000) || age >= 8 * 60 * 1000;
  if (!due) return;
  lastWarmAt = Date.now();
  refreshMatchesList('').catch((e) => { console.error('[matches] list refresh failed:', (e && e.message) || e); });
}, MATCHES_WARM_EVERY_MS).unref?.();

// Only what changed since the browser's last look: a new match, a match that went live, a first clock reading.
// The server pushes MATCHES_CHANGED over the WebSocket; the browser then asks for just those matches (a few KB)
// instead of downloading the whole list again. since < 0 only reports the current position (no matches).
const CHANGES_WINDOW_BACK_MS = 2 * 24 * 3600 * 1000;
const CHANGES_WINDOW_FWD_MS = 21 * 24 * 3600 * 1000;
router.get('/changes', wrap(async (req, res) => {
  const delta = await trimDeltaForRequest(req);
  const info = getChangesSince(Number(req.query.since), String(req.query.boot || ''));
  const reply = { boot: info.boot, seq: info.seq, full: info.full, matches: [] };
  if (info.full || !info.ids.length) return res.json(trimBody(reply, delta));
  const { rows } = await queryWithRetry(`SELECT ${MATCH_COLUMNS_LIST} FROM matches_cache WHERE id = ANY($1::text[])`, [info.ids]);
  const now = Date.now();
  for (const r of rows) {
    const start = Date.parse(r.start_time);
    const inWindow = r.status === 'LIVE' || (Number.isFinite(start) && start > now - CHANGES_WINDOW_BACK_MS && start < now + CHANGES_WINDOW_FWD_MS);
    if (!inWindow) continue;
    try { reply.matches.push(mapEventToMatch(r)); } catch (err) { console.error(`[matches] skipped unreadable changed row ${r && r.id}: ${err && err.message}`); }
  }
  res.json(trimBody(reply, delta));
}));

// The import is throttled (IMPORT_THROTTLE_MS) and used to start only when somebody asked for the list. With the
// browsers now fed by pushes, nobody asks that often, so tick here: a new match gets imported (and pushed) on time.
setInterval(() => {
  try { Promise.resolve(ensureLondon365Import()).catch(() => {}); } catch { /* the throttle reports its own problems */ }
}, 30000).unref?.();

// Only the matches in play (a few dozen rows, 1X2 only): what the browser asks for FIRST when a tab is opened or
// comes back, so minutes, scores and live odds are current in a fraction of a second instead of after the full list.
// Not every row that ever had a live status: a finished match keeps live_status = 'ended', so "live_status IS NOT NULL"
// alone returned every match of the last 48 hours (about a thousand rows, each with its raw JSON stripped in SQL) on every
// call -- and this route is asked on every page load and from the login screen. A match that kicked off in the last 6 hours
// still covers anything in play or just ended; the full list already carries the older finished ones.
// The answer is kept 2 s and identical requests share one build.
const LIVE_LIST_TTL_MS = 2000;
let liveListCache = null; // { at, body }
let liveListInflight = null;
async function buildLiveList() {
  const { rows } = await queryWithRetry(
    `SELECT ${MATCH_COLUMNS_LIST} FROM matches_cache
      WHERE status = 'LIVE' OR (live_status IS NOT NULL AND start_time_tz(start_time) > NOW() - interval '6 hours')`
  );
  const matches = [];
  for (const r0 of rows) {
    const r = overlayLiveTick(r0, getLatestLiveTick(r0.id));
    try { matches.push(mapEventToMatch(r)); } catch (err) { console.error(`[matches] skipped unreadable live row ${r0 && r0.id}: ${err && err.message}`); }
  }
  return { matches: dedupeMatches(matches, logMerge) };
}
router.get('/live', wrap(async (req, res) => {
  const delta = await trimDeltaForRequest(req);
  if (delta) res.setHeader('Cache-Control', 'private, no-store');
  if (liveListCache && Date.now() - liveListCache.at < LIVE_LIST_TTL_MS) return res.json(trimBody(liveListCache.body, delta));
  if (!liveListInflight) {
    liveListInflight = buildLiveList()
      .then((body) => { liveListCache = { at: Date.now(), body }; return body; })
      .finally(() => { liveListInflight = null; });
  }
  res.json(trimBody(await liveListInflight, delta));
}));
router.get('/live-health', wrap(async (_req, res) => {
  const { rows } = await queryWithRetry(
    `SELECT id, live_minute, live_minute_updated_at, live_home_score, live_away_score
       FROM matches_cache
      WHERE id LIKE 'l365-%' AND status <> 'FINISHED'
        AND start_time_tz(start_time) > NOW() - interval '8 hours' AND start_time_tz(start_time) <= NOW()`,
    [], { attemptTimeoutMs: 5000 }
  );
  res.json(summarizeLiveHealth(rows));
}));

router.get('/:id/odds-history', wrap(async (req, res) => {
  const { rows } = await queryWithRetry(
    'SELECT market_id, selection_id, old_odds, new_odds, changed_by, reason, created_at FROM odds_history WHERE match_id = $1 ORDER BY created_at ASC',
    [req.params.id]
  );
  const delta = await trimDeltaForRequest(req);
  res.json({ history: delta ? rows.map((r) => ({ ...r, old_odds: trimOdds(r.old_odds, delta), new_odds: trimOdds(r.new_odds, delta) })) : rows });
}));

// Live stats + match events for the Match Details "Statistika"/"Ngjarjet"
// tabs. Both tables are already populated by the live sync above when the
// source feed provides them (see persistEvent/syncSource) — this just
// exposes what was already being written but never read back.
//
// Staleness rule: if the live feed has stopped updating this match's stats
// for longer than STATS_STALE_MS while it's still marked LIVE, `statistics`
// is returned as null instead of the frozen last-known numbers — a dead
// feed silently freezing on "63% possession" forever is a worse experience
// than showing nothing, and the frontend can't tell the difference between
// "genuinely still 63%" and "stopped updating 10 minutes ago" without this.
// `last_updated` is always included (even when statistics is null) so the
// frontend/future debugging can verify freshness independent of this rule.
const STATS_STALE_MS = 60000;

// The ticket screen asks for the timeline of every leg at once and again every few seconds, and each answer costs several
// database queries (twin lookup, events, stats) on a busy server. Answers are kept for a few seconds and identical
// requests that arrive while one is being built share it.
const LIVE_DETAIL_TTL_MS = 4000;
const liveDetailMemo = new Map(); // id -> { at, body } | { promise }
async function buildLiveDetail(reqId) {
  // A ticket points at the pre-match record; the events live under its in-play twin (same fixture, other provider id).
  const own = await queryWithRetry('SELECT * FROM matches_cache WHERE id = $1', [reqId]);
  let sourceId = reqId;
  if (own.rows[0]) {
    // Both lookups at once (they used to run one after the other: two more database round trips before the page's
    // data was even asked for). The in-play twin wins; otherwise the same-fixture record that holds the events.
    const [twinId, eventId] = await Promise.all([
      liveSourceIdFor(queryWithRetry, own.rows[0]),
      eventSourceIdFor(queryWithRetry, own.rows[0]),
    ]);
    sourceId = twinId && twinId !== own.rows[0].id ? twinId : (eventId || own.rows[0].id);
  }
  const mid = sourceId || reqId;
  const [{ rows: statsRows }, { rows: eventRows }, { rows: cacheRows }] = await Promise.all([
    queryWithRetry('SELECT * FROM live_statistics WHERE match_id = $1', [mid]),
    queryWithRetry(
      'SELECT minute, type, team, player, detail, created_at, half FROM match_events WHERE match_id = $1 ORDER BY created_at ASC',
      [mid]
    ),
    queryWithRetry('SELECT home_team, away_team, live_minute, live_home_score, live_away_score, status, live_minute_updated_at FROM matches_cache WHERE id = $1', [mid]),
  ]);
  const cache = cacheRows[0];
  const lastUpdated = statsRows[0] ? Number(statsRows[0].updated_at) : null;
  const statistics = buildLiveStatistics(statsRows[0] || null, cache || null, Date.now(), STATS_STALE_MS);
  const shownEvents = cache
    ? reconcileEvents(eventRows, {
        homeTeam: cache.home_team, awayTeam: cache.away_team,
        homeScore: cache.live_home_score, awayScore: cache.live_away_score,
        cardsHome: statsRows[0]?.cards_home, cardsAway: statsRows[0]?.cards_away,
      })
    : eventRows;
  // Goals are stored with the team NAME of the in-play record, while a ticket shows the pre-match record's spelling
  // ("Man City" vs "Manchester City"): the page could not tell which side scored, so the goal had no side and the
  // half-time marker counted 0-0. Hand every event a plain 'home' / 'away' instead (names that still match nothing stay as they are).
  const sideEvents = cache
    ? shownEvents.map((e) => {
        if (!e || !e.team || e.team === 'home' || e.team === 'away') return e;
        if (e.team === cache.home_team || sameTeam(e.team, cache.home_team)) return { ...e, team: 'home' };
        if (e.team === cache.away_team || sameTeam(e.team, cache.away_team)) return { ...e, team: 'away' };
        return e;
      })
    : shownEvents;
  // Penalty shootout of a cup tie (after the 90 minutes): its score, so the page can show it. Only for a level score (a
  // decided match never goes to penalties); one primary-key read, and only for finished / live matches.
  let shootout = null;
  const c = cacheRows && cacheRows[0];
  if (c && (c.status === 'FINISHED' || c.status === 'LIVE') && c.live_home_score != null && c.live_home_score === c.live_away_score) {
    const snap = await loadShootout(mid).catch(() => null);
    // shown while it is being played (some kicks read), and once over only when it is a real result (a winner, six kicks or more)
    const kicks = (snap && (snap.homeTaken + snap.awayTaken)) || 0;
    if (snap && kicks > 0 && (!snap.ended || (kicks >= 6 && snap.homeScored !== snap.awayScored))) shootout = { home: snap.homeScored, away: snap.awayScored, ended: Boolean(snap.ended) };
  }
  return { statistics, events: sideEvents, last_updated: lastUpdated, shootout };
}
router.get('/:id/live-detail', wrap(async (req, res) => {
  const id = req.params.id;
  const hit = liveDetailMemo.get(id);
  if (hit && hit.body && Date.now() - hit.at < LIVE_DETAIL_TTL_MS) return res.json(hit.body);
  if (hit && hit.promise) return res.json(await hit.promise);
  const promise = buildLiveDetail(id);
  liveDetailMemo.set(id, { promise });
  try {
    const out = await promise;
    liveDetailMemo.set(id, { at: Date.now(), body: out });
    if (liveDetailMemo.size > 300) liveDetailMemo.delete(liveDetailMemo.keys().next().value);
    return res.json(out);
  } catch (err) {
    liveDetailMemo.delete(id);
    throw err;
  }
}));

router.get('/:id', wrap(async (req, res) => {
  const { rows } = await queryWithRetry('SELECT * FROM matches_cache WHERE id = $1', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Match not found' });
  // Somebody opened this pre-match game: the 1xBet fill may add corner / yellow-card odds it lacks (no request is made here).
  if (rows[0].status === 'UPCOMING') noteXbetDemand(rows[0].id);
  // Pre-match record of a match that is being played under another provider id: show the twin's score and minute.
  const sourceId = await liveSourceIdFor(queryWithRetry, rows[0]);
  // In-play corner / card totals are only offered while the live counter is fresh (see marketRules). The counters belong to the
  // record that is being played (the twin when there is one): the pre-match record has none of its own, so reading them from it
  // left every corner / card total closed on a match that was live under its twin's id.
  const counterId = sourceId || rows[0].id;
  const attachCounters = async (row) => {
    const lc = await readLiveCorners({ query: queryWithRetry }, counterId);
    if (lc) row.live_corners = lc;
    const cc = await readLiveCards({ query: queryWithRetry }, counterId);
    if (cc) row.live_cards = cc;
  };
  if (rows[0].status === 'LIVE' || rows[0].live_status != null || (sourceId && sourceId !== rows[0].id)) await attachCounters(rows[0]);
  let match = mapEventToMatch(rows[0]);
  if (sourceId && sourceId !== rows[0].id) {
    const { rows: twinRows } = await queryWithRetry('SELECT * FROM matches_cache WHERE id = $1', [sourceId]);
    if (twinRows[0]) {
      if (twinRows[0].status === 'LIVE' || twinRows[0].live_status != null) await attachCounters(twinRows[0]);
      const merged = dedupeMatches([match, mapEventToMatch(twinRows[0])]);
      if (merged.length === 1) match = { ...merged[0], id: match.id, liveSourceId: sourceId };
    }
  }
  const delta = await trimDeltaForRequest(req);
  if (delta) res.setHeader('Cache-Control', 'private, no-store');
  res.json(trimBody({ match }, delta));
}));

export default router;
