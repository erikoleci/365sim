// The in-play loop: scores, clock and odds from the live endpoint, end-of-match detection, settlement.
import { noteLiveSyncCompleted, missedLiveCycles } from './liveState.js';
import { getWatchedMatchIds, pushMatchEnded } from '../ws.js';
import pool from '../db.js';
import { sampleFeedKeys } from '../feedKeySampler.js';
import { bump } from '../feedStats.js';
import { selectDetailTargets, markDetailFetched, pruneDetailAt } from '../liveDetailPlan.js';
import { isTrackedGame, hasKnownLiveMatches, retainLiveKnown, noteMatchStatus, forgetLiveRow } from '../liveTracker.js';
import { forgetLiveState } from '../london365GameDetails.js';
import { unsubscribeGameDetails } from '../london365Socket.js';
import { canSettleFromLiveScore, settleMatch, explainSettleBlock } from '../matchSettlement.js';
import { minuteOf } from '../marketPeriods.js';
import { trackClock, isRegularTimeFinished, fullTimeWasSeen, forgetFullTime, SHOOTOUT_STATUSES } from '../regularTimeClose.js';
import { lastShootoutActivity } from '../shootout.js';
import { getFsPhase, forgetFsPhase } from '../fsPhase.js';
import { fsDecision } from '../fsDecision.js';
import { LIVE_INTERVAL_MS, ENABLED, DETAIL_DELAY_MS, sleep, SPORTS_RAW } from './config.js';
import { rememberStream } from '../liveTv.js';
import { ensureMarketNamesLoaded, fetchLiveRows, parseOddString, usableLiveOdds, buildEvent, FULL_LIVE_MIN_MARKETS } from './markets.js';
import { resolveSports, api } from './api.js';
import { leagueById, resolveLeagueByName } from './leagueRegistry.js';
import { isAllowedByCountryFilter } from './leagueRules.js';
import { isTicketedFixture } from './ticketedFixtures.js';
import { ingestProviderEvents } from './providerEvents.js';
import { isoFromWholeDate, parseScore, normalizeLiveMinute } from './clock.js';
import { upsertMatch, recordGoalIfChanged } from './persist.js';
import { leagueKeyFromCountry } from './leagueKeys.js';
import { endTwinVerdict } from '../liveTwin.js';
import { pickFinishedTwin, MAX_LIVE_HOURS } from './abandonedLive.js';
import { reconcileFinishedGoals } from '../goalReconcile.js';

// ---- feed watch (log only) -------------------------------------------------------------------------------------------------
// "Is the provider sending it?" For every match somebody has a pending ticket on that kicked off a while ago but still has no live
// data, say once in the log whether the provider's live list had it and whether our filter let it in. Nothing here changes a match.
const feedSeen = new Map(); // 'l365-<id>' -> { verdict, name, league, at }
export function noteFeedGame(id, g, verdict) {
  if (feedSeen.size > 4000) feedSeen.clear();
  feedSeen.set(id, { verdict, name: (g.home_team || '?') + ' v ' + (g.away_team || '?'), league: g.league || '', at: Date.now(), hasScore: g.score != null || g.home_score != null, hasMinute: g.current_minute != null });
}
export const feedVerdictFor = (id, now = Date.now()) => {
  const f = feedSeen.get(id);
  if (!f || now - f.at > 5 * 60000) return { verdict: 'NOT_IN_PROVIDER_LIVE_LIST' };
  return f;
};
const feedWatchLogged = new Map(); // id -> ms
let feedWatchAt = 0;
export async function runFeedWatch(now = Date.now()) {
  if (now - feedWatchAt < 2 * 60000) return 0;
  feedWatchAt = now;
  let n = 0;
  try {
    const { rows } = await pool.query(
      `SELECT DISTINCT m.id, m.home_team, m.away_team, m.league, m.start_time, m.status FROM matches_cache m
         JOIN bet_selections bs ON bs.match_id = m.id AND bs.status = 'PENDING'
        WHERE m.id LIKE 'l365-%' AND m.status <> 'FINISHED' AND m.live_minute IS NULL AND m.live_home_score IS NULL
          AND m.start_time::timestamptz BETWEEN $1::timestamptz AND $2::timestamptz`,
      [new Date(now - 4 * 3600000).toISOString(), new Date(now - 8 * 60000).toISOString()]);
    for (const r of rows) {
      if (now - (feedWatchLogged.get(r.id) || 0) < 30 * 60000) continue;
      feedWatchLogged.set(r.id, now);
      const v = feedVerdictFor(r.id, now);
      const min = Math.round((now - Date.parse(r.start_time)) / 60000);
      console.warn('[feed-watch] ' + r.id + ' ' + r.home_team + ' v ' + r.away_team + ' (' + r.league + ') kicked off ' + min + ' min ago, has a pending ticket and NO live data: provider live list = ' + v.verdict + (v.name ? ' as "' + v.name + '" / ' + v.league : ''));
      n++;
    }
    if (feedWatchLogged.size > 500) feedWatchLogged.clear();
  } catch (err) { console.error('[feed-watch] failed:', err.message); }
  return n;
}

const resultListSample = { at: 0, len: 0, text: '' };
// Twin check before a record is closed from its own score (see endTwinVerdict). Cannot tell -> wait, never settle on a guess.
async function endTwinVerdictFor(row) {
  try {
    const t = Date.parse(row.start_time);
    if (Number.isNaN(t)) return { action: 'own' };
    const { rows } = await pool.query(
      `SELECT id, home_team, away_team, start_time, league, status, result_home, result_away FROM matches_cache
        WHERE id LIKE 'l365-%' AND id <> $1 AND (live_home_score IS NOT NULL OR live_minute IS NOT NULL OR result_home IS NOT NULL)
          AND start_time::timestamptz BETWEEN $2::timestamptz AND $3::timestamptz`,
      [row.id, new Date(t - 20 * 60000).toISOString(), new Date(t + 20 * 60000).toISOString()]);
    return endTwinVerdict(row, rows);
  } catch { return { action: 'wait' }; }
}
export const SKIP_END_DETECTION = Symbol('skip-end-detection');
// A match that has logged live events (goal, card, corner...) or live statistics WAS live: it is never "a match that never went
// live". Besiktas - Hapoel Beer Sheva (2026-11-26) had two yellow cards logged, dropped out of the list at 31', and was closed
// by the "no score/clock" branch of the end detection; its tickets were then decided on a stale picture.
export async function hadLiveEvidence(id, { db = pool } = {}) {
  try {
    const ev = await db.query('SELECT 1 FROM match_events WHERE match_id = $1 LIMIT 1', [id]);
    if (ev.rows && ev.rows.length) return true;
    const st = await db.query('SELECT 1 FROM live_statistics WHERE match_id = $1 LIMIT 1', [id]);
    return Boolean(st.rows && st.rows.length);
  } catch { return true; } // cannot tell: the safe answer is "it was live" (not closed)
}
// A live game that dropped out of the provider's list for a few cycles is closed by the end detection below; when it was
// closed WITHOUT a result (never settled, no final score) and the provider lists it live again with a score and a clock, it
// was not over: put it back to LIVE (Besiktas - Hapoel Beer Sheva, 2026-11-26: closed at 31', back at half-time, stayed FINISHED
// and hidden). Never touches a match that has a final result, or one that started more than 3 h ago.
export async function reviveWronglyClosedMatch(id, { minute, score, db = pool } = {}) {
  const m = parseInt(String(minute || ''), 10);
  if (!score || score.home == null || score.away == null || !Number.isFinite(m) || m < 1 || m > 125) return false;
  const { rows } = await db.query(
    `UPDATE matches_cache SET status = 'LIVE'
      WHERE id = $1 AND status = 'FINISHED' AND result_home IS NULL AND result_away IS NULL
        AND start_time::text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' AND NOW() - start_time::text::timestamptz <= INTERVAL '3 hours'
      RETURNING id`, [id]);
  const done = Boolean(rows && rows.length);
  if (done) console.log('[london365] ' + id + ' was closed without a result but the provider lists it live again (' + minute + ', ' + score.home + '-' + score.away + '): back to LIVE');
  return done;
}
// A match we already closed (FINISHED) that the provider lists again with a DIFFERENT score than the one we closed on: the
// closing was early (Dayrout, Primeiro de Agosto, Mawlai... all ended 1 goal or more short of the live score). Pure check on the
// row upsertMatch already read, so it costs no extra query. It only reports; tickets are never touched automatically.
export function isLateScoreChange(prev, score) {
  if (!prev || !score || String(prev.status || '').toUpperCase() !== 'FINISHED') return false;
  if (prev.live_home_score == null || prev.live_away_score == null) return false;
  return Number(score.home) !== Number(prev.live_home_score) || Number(score.away) !== Number(prev.live_away_score);
}
// A match that drops out of the feed with the clock at 88'-99' may still be in stoppage time (Frosinone - Inter: dropped at 89', the
// 4-4 came at 90'+, the match was closed on 4-3 and its tickets decided on it). Keep it LIVE for this long after it first went missing;
// the clock of the record is NOT used (it can be frozen), only how long the feed has been silent. 0 = off.
const END_HOLD_MS = Math.max(0, Number(process.env.SETTLE_END_HOLD_MS ?? 4 * 60000));
export function holdForStoppageTime({ liveMinute, missingSince, now = Date.now(), holdMs = END_HOLD_MS }) {
  const m = minuteOf(liveMinute);
  if (holdMs <= 0 || m == null || m < 85 || m >= 100) return false;
  return Number.isFinite(missingSince) && now - missingSince < holdMs;
}
const missingSinceById = new Map();
const SHOOTOUT_MAX_SILENT_MS = Math.max(1, Number(process.env.SHOOTOUT_MAX_SILENT_MIN ?? 25)) * 60000;
const keptLiveForShootout = new Map(); // matchId -> when the 90 minutes were settled // matches whose 90 minutes are settled while the shootout is still being played
// Asked only for a match whose 90 minutes are over (rare), never for every live row of every cycle.
async function hasShootoutMarkets(matchId) {
  try {
    const { rows } = await pool.query("SELECT raw_json ~* 'skuadra qe kualifikohet|sakte me penallti' AS s FROM matches_cache WHERE id = $1", [matchId]);
    return Boolean(rows[0] && rows[0].s);
  } catch { return false; }
}
const clockSeen = new Map(); // id -> { text, since }: since when the clock shows the same value
// Closes a LIVE row on a final score: the same steps as every other end path (settle, tell the clients, forget the state).
async function finishLiveRow(row, home, away, why, { writeScore = false } = {}) {
  if (writeScore) await pool.query('UPDATE matches_cache SET live_home_score = $2, live_away_score = $3 WHERE id = $1', [row.id, home, away]);
  await pool.query("UPDATE matches_cache SET live_status = 'ended' WHERE id = $1 AND live_status IS DISTINCT FROM 'ended'", [row.id]);
  await settleMatch(row.id, home, away);
  pushMatchEnded(row.id, { homeScore: home, awayScore: away });
  forgetLiveState(row.id);
  unsubscribeGameDetails(row.id);
  noteMatchStatus(row.id, 'FINISHED');
  forgetLiveRow(row.id);
  clockSeen.delete(row.id);
  forgetFullTime(row.id);
  keptLiveForShootout.delete(row.id);
  forgetFsPhase(row.id);
  missedLiveCycles.delete(row.id);
  missingSinceById.delete(row.id);
  console.log('[london365] ' + why + ' ' + row.id + ' ' + home + '-' + away + ' (live_status=' + JSON.stringify(row.live_status) + ' minute=' + JSON.stringify(row.live_minute) + ')');
}
const fsMismatchLogged = new Map();

// Pure decision logic, exported for direct testing: should a match that's
// marked LIVE in the DB but missing from the provider's current live list
// be settled as finished right now?
export function shouldSettleMissingLiveMatch({ consecutiveMisses, fetchedAt, startTime, now = Date.now() }) {
  const confirmedMissing = consecutiveMisses >= 2;
  const stale = Number(fetchedAt) < now - 8 * 60 * 1000;
  const oldKickoff = Date.parse(startTime) < now - 2.5 * 60 * 60 * 1000;
  return confirmedMissing || stale || oldKickoff;
}
// Auto-settling pays/loses real bets, so it may only use a score the provider
// actually reported. A row that never had a live clock or a stored score (it was
// listed but never went live in our feed) has no result: settling it as 0-0 would
// decide every pending bet on an invented score. Such rows are closed without
// settlement and their bets stay PENDING for manual settlement.
export function hasRealLiveResult(row) {
  if (!row) return false;
  const hasScore = row.live_home_score != null && row.live_away_score != null;
  const hasClock = row.live_minute != null && String(row.live_minute).trim() !== '';
  return hasScore && hasClock;
}
// A match the provider STILL lists as live although it must be over. It used to be closed only when it had a score AND a
// clock; a listed-but-clockless match (small leagues, youth games) stayed LIVE for ever and its tickets never closed.
//   - 3 h+ after kickoff with a score the settlement rules trust (canSettleFromLiveScore): settle from it;
//   - frozen clock projected past full time: settle from it (needs score + clock);
//   - 4 h+ after kickoff with no usable result at all: close it (leaves every LIVE list) WITHOUT settling; its tickets
//     stay for the second-source / manual settlement and are never decided on an invented score.
export const GHOST_LIVE_MS = 150 * 60 * 1000; // no usable score at all, 2.5 h after kickoff
export function isOverdueLive(row, now = Date.now()) {
  if (!row) return false;
  const kickoffMs = Date.parse(row.start_time);
  const sinceKickoff = Number.isFinite(kickoffMs) ? now - kickoffMs : 0;
  const lastMinute = parseInt(String(row.live_minute || ''), 10);
  const silentMs = now - Number(row.live_minute_updated_at || 0);
  const stampKnown = Number(row.live_minute_updated_at) > 0;
  const stalledPastEnd = Number.isFinite(lastMinute) && stampKnown && silentMs >= 20 * 60000 && lastMinute + silentMs / 60000 >= 92;
  const clockDead = !stampKnown || silentMs >= 10 * 60000; // the clock is not moving any more
  if (hasRealLiveResult(row) && (stalledPastEnd || sinceKickoff >= 180 * 60000 || (sinceKickoff >= 125 * 60000 && clockDead))) return true;
  if (sinceKickoff >= 125 * 60000 && canSettleFromLiveScore(row, now)) return true; // score without a clock (trusted from 130 min)
  return sinceKickoff >= GHOST_LIVE_MS; // nothing usable and far too old to be playing
}

// "missing live data" is logged per game; with ~100 live games and a cycle every
// 30s that is hundreds of lines a minute and buries everything else. Once per game
// per 10 minutes is enough to see which games are affected.
export const missingLiveLoggedAt = new Map();
export const MISSING_LIVE_LOG_EVERY_MS = 10 * 60 * 1000;
export function shouldLogMissingLive(gameId, now = Date.now()) {
  const last = missingLiveLoggedAt.get(gameId);
  if (last != null && now - last < MISSING_LIVE_LOG_EVERY_MS) return false;
  if (missingLiveLoggedAt.size > 2000) missingLiveLoggedAt.clear();
  missingLiveLoggedAt.set(gameId, now);
  return true;
}
// Per cycle, at most this many live games get the full-market refresh (see
// liveDetailPlan.js). The cheap list data covers all the others. 0 = no limit (default: every live game gets its odds every cycle).
export const LIVE_DETAIL_BUDGET = Math.max(0, Number(process.env.LONDON365_LIVE_DETAIL_BUDGET ?? 0));
// Games that must be refreshed first: ones with an open bet, and ones a client is
// looking at right now. Bare provider ids (no "l365-" prefix).
export let priorityLookupWarned = false;
export async function collectPriorityGameIds() {
  const ids = new Set();
  try {
    for (const id of getWatchedMatchIds()) ids.add(String(id));
    const { rows } = await pool.query("SELECT DISTINCT match_id FROM bet_selections WHERE status = 'PENDING'");
    for (const r of rows) ids.add(String(r.match_id).replace(/^l365-/, ''));
  } catch (err) {
    // Priority is an optimisation; never let it stop a cycle. Logged once.
    if (!priorityLookupWarned) {
      priorityLookupWarned = true;
      console.error('[london365] could not load bet/viewer priority for the detail refresh:', err.message);
    }
  }
  return ids;
}
export const LIVE_CONCURRENCY = Math.max(1, Number(process.env.LONDON365_LIVE_CONCURRENCY || 6));
// Upper bound for the adaptive value below; kept at the DB pool size (8) because
// every in-flight game ends in a database write.
export const LIVE_CONCURRENCY_MAX = Math.max(LIVE_CONCURRENCY, Number(process.env.LONDON365_LIVE_CONCURRENCY_MAX || 8));
// The number of live matches changes from day to day (a handful midweek, well over
// a hundred on a big Saturday). A fixed parallelism makes the cycle time grow
// linearly with that number until it no longer fits in the 30s interval, so the
// parallelism grows with the load instead: ~1 extra lane per 12 games above the
// base, capped at LIVE_CONCURRENCY_MAX.
export function liveConcurrencyFor(gameCount) {
  return Math.min(LIVE_CONCURRENCY_MAX, Math.max(LIVE_CONCURRENCY, Math.ceil((gameCount || 0) / 12)));
}
// Runs `worker` over `items` with at most `limit` in flight. Workers must
// handle their own errors (a rejection would abort the pool).
export async function runPool(items, limit, worker) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await worker(item);
    }
  });
  await Promise.all(lanes);
}
// A cycle that is still running when the next tick fires is skipped, not
// stacked: overlapping cycles multiply the request rate against a provider
// that already answers "Something went wrong" under load, which is exactly
// what left half the live matches without minute/odds.
export let liveSyncRunning = false;
export let liveSyncStartedAt = 0;
export let liveSyncToken = 0;
// A cycle older than this is considered stuck (a hung request or lock) and is
// abandoned: the guard is released and a fresh cycle starts. Without it one stuck
// cycle would make every later cycle skip, freezing all live data until a restart.
export const LIVE_CYCLE_MAX_MS = Math.max(LIVE_INTERVAL_MS * 3, 90000);
// 'start' a new cycle, 'skip' this tick (previous cycle still healthy), or
// 'reset' (previous cycle is stuck: release the guard and start anyway).
export function liveCycleDecision(running, startedAt, now, maxMs) {
  if (!running) return 'start';
  return now - startedAt < maxMs ? 'skip' : 'reset';
}
export function syncLondon365Live() {
  const decision = liveCycleDecision(liveSyncRunning, liveSyncStartedAt, Date.now(), LIVE_CYCLE_MAX_MS);
  if (decision === 'skip') {
    bump('live.cycle_skipped_overlap');
    return Promise.resolve({ games: 0, skipped: true });
  }
  if (decision === 'reset') {
    console.error('[london365] live cycle stuck for ' + (Date.now() - liveSyncStartedAt) + 'ms — releasing the guard and starting a fresh cycle');
    bump('live.cycle_watchdog_reset');
  }
  const token = ++liveSyncToken;
  liveSyncRunning = true;
  liveSyncStartedAt = Date.now();
  const startedAt = liveSyncStartedAt;
  return syncLondon365LiveOnce().finally(() => {
    // Only the newest cycle may release the guard (an abandoned one finishing late must not).
    if (token === liveSyncToken) liveSyncRunning = false;
    const took = Date.now() - startedAt;
    if (took > LIVE_INTERVAL_MS) {
      console.warn('[london365] live cycle took ' + took + 'ms (> ' + LIVE_INTERVAL_MS + 'ms interval) — consider raising LONDON365_LIVE_CONCURRENCY');
    }
  });
}
// live game exposes its complete market set on /ajax/livegame/{id} — same
// row shape as the prematch detail endpoint — so we fetch it per game and
// merge it into the cached event. Games that leave the live feed are
// auto-settled with their last known score so final results appear.
export async function syncLondon365LiveOnce() {
  if (!ENABLED) return { games: 0 };
  await ensureMarketNamesLoaded();
  let gamesSynced = 0;
  let detailFailures = 0;
  let detailFetched = 0;
  let liveSeen = 0;
  let noMinute = 0;
  let noScore = 0;
  let noOdds = 0;
  const liveIds = new Set();

  for (const sid of await resolveSports()) {
    let games;
    try {
      games = await api('/ajax/livegames', { method: 'POST', body: { sport: sid, market_type: 1 } });
    } catch (err) {
      console.error('[london365] livegames sport ' + sid + ' failed:', err.message);
      continue;
    }
    if (!Array.isArray(games)) continue;

    const detailTargets = selectDetailTargets(games, { budget: LIVE_DETAIL_BUDGET, priorityIds: await collectPriorityGameIds() });
    const processGame = async (g) => {
      if (!g || !g.id) return;
      sampleFeedKeys('rest.livegames.game', g);
      // Evidence only: the provider's own event list for a live game ("result_list") is not read by anything yet; log one
      // full value now and then (longest seen in the last 5 minutes) to learn its format and whether it holds 2nd-half events.
      if (g.result_list && String(g.result_list).length > resultListSample.len) { resultListSample.len = String(g.result_list).length; resultListSample.text = '[result-list] ' + (g.name || g.id) + ' min=' + g.current_minute + ' score=' + g.result + ' :: ' + String(g.result_list).slice(0, 700); }
      if (Date.now() - resultListSample.at > 5 * 60 * 1000 && resultListSample.text) { console.log(resultListSample.text); resultListSample.at = Date.now(); resultListSample.len = 0; resultListSample.text = ''; }
      const resolvedLeagueEarly = (g.league_id != null && leagueById.get(String(g.league_id))) || resolveLeagueByName(g.league);
      // Same country allowlist as the prematch import — a live match from a
      // country outside LONDON365_ONLY_COUNTRIES shouldn't sneak into the
      // feed just because it's currently in-play. Previously, an
      // unresolvable league (leagueById miss — e.g. right after a
      // FORCE_RESET/restart, before the main import loop has repopulated
      // leagueById) was let through unconditionally, since we "couldn't yet
      // know their country". In practice this was a real hole: for the
      // whole window before leagueById catches up, EVERY country's live
      // games passed straight through this filter and got cached — which is
      // exactly how India/Malaysia matches kept reappearing after a reset
      // even with ONLY_COUNTRIES set. Now falls back to the same
      // name-based guess (leagueCountryToken) applySocketGame uses, so an
      // unresolved league is judged by its own name instead of let through.
      //
      // BUT: if we already hold this match (it passed this exact filter at
      // import time, using the catalog's own league text), skip re-judging
      // it here from the LIVE payload's text. The live feed's `g.league`
      // string isn't guaranteed to be phrased identically to the prematch
      // catalog's (observed concretely: UEFA Nations League fixtures sitting
      // frozen at 0-0/LIVE for hours — the live payload's league text failed
      // the name-pattern match that the import-time text had passed,
      // silently dropping them from every refresh forever after). Trusting
      // our own already-accepted classification is strictly safer than
      // re-deriving it from a second, differently-shaped copy of the same
      // information — a match can only reach isTrackedGame() by having
      // already cleared this same filter once.
      if (!isTrackedGame('l365-' + g.id) && !isAllowedByCountryFilter(g, resolvedLeagueEarly) && !isTicketedFixture(g)) { noteFeedGame('l365-' + g.id, g, 'DROPPED_BY_FILTER'); return; }
      noteFeedGame('l365-' + g.id, g, 'ACCEPTED');
      liveIds.add('l365-' + g.id);
      liveSeen++;
      // The provider's own list of corners / cards (see providerEvents.js): logged even when the game-details socket delivers nothing.
      if (g.result_list) await ingestProviderEvents('l365-' + g.id, g.result_list, g.current_minute, { score: (() => { const m = /^(\d+)\s*-\s*(\d+)$/.exec(String(g.result || '').trim()); return m ? { home: Number(m[1]), away: Number(m[2]) } : null; })() }).catch((err) => console.error('[london365] provider events ' + g.id + ' failed:', err.message));
      // Each game processed independently: one malformed/failing game must
      // never abort the whole sync cycle. Before this, an uncaught error
      // here (e.g. a bad upsert) threw past this loop entirely, skipping
      // every remaining live game AND the end-detection sweep below for
      // that whole cycle — repeated every ~30s, a stuck live match could
      // sit frozen for hours since the cleanup that would have settled it
      // never got a chance to run.
      try {
        let rows = [];
        let liveMeta = null;
        let fromDetail = false; // the rows are the provider's full in-play catalog (detail endpoint), not the packed list
        if (detailTargets.has(String(g.id))) {
          try {
            if (DETAIL_DELAY_MS) await sleep(DETAIL_DELAY_MS);
            rows = await fetchLiveRows(g.id);
            liveMeta = rows.meta || null;
            if (liveMeta && liveMeta.streamUrl) rememberStream(g.id, liveMeta.streamUrl);
            fromDetail = rows.some((o) => o && !Number.isNaN(o.coef));
            markDetailFetched(g.id);
            detailFetched++;
          } catch (err) {
            detailFailures++;
            console.error('[london365] livegame detail ' + g.id + ' failed (falling back to packed list odds):', err.message);
          }
        }
        if (!rows.length) rows = parseOddString(g.odd);
        const odds = usableLiveOdds(rows, g.odd);
        // A live match whose markets are all locked/suspended has NO odds rows
        // (the site shows padlocks). It used to be skipped here, so its score,
        // clock and status froze at the first value. Only skip when there is
        // nothing live to record either; empty markets merge into the cached
        // event (mergeEvents), so the known odds are kept.
        if (!odds.length) { noOdds++; if (shouldLogMissingLive('odds-' + g.id)) console.warn('[london365] game ' + g.id + ' (' + g.home_team + ' - ' + g.away_team + ') has NO odds from the provider (detail rows=' + rows.length + ', list odd=' + JSON.stringify(g.odd) + ')'); }
        if (!odds.length && !((liveMeta && (liveMeta.result || liveMeta.minute)) || g.result || g.current_minute)) return;
        const ev = buildEvent(g.id, g.home_team, g.away_team, isoFromWholeDate(g.whole_date, g.game_date, g.game_time) || new Date().toISOString(), odds, { apiId: g.api_id });
        if (fromDetail && new Set(odds.map((o) => o.marketId)).size >= FULL_LIVE_MIN_MARKETS) ev.liveFull = true; // see applyFullLiveCatalog
        // liveMeta comes from /ajax/livegame/{id} (per-game detail, confirmed
        // against the live provider) and is far more reliable than g.result/
        // g.current_minute from the /ajax/livegames LIST response, which was
        // leaving score/minute empty for most matches — see fetchLiveRows.
        const score = parseScore((liveMeta && liveMeta.result) || g.result);
        const minute = normalizeLiveMinute((liveMeta && liveMeta.minute) || g.current_minute || null);
        // Diagnostic only (no behavior change) -- helps confirm/deny the
        // separate claim that field T can substitute as a minute source
        // when this path is empty, without trusting that claim yet.
        if (!minute) noMinute++;
        if (!score) noScore++;
        if ((!minute || !score) && shouldLogMissingLive(g.id)) {
          console.warn(
            '[london365] game ' + g.id + ' missing live data — ' +
            'detailFetched=' + Boolean(liveMeta) +
            ' liveMeta.minute=' + JSON.stringify(liveMeta && liveMeta.minute) +
            ' liveMeta.result=' + JSON.stringify(liveMeta && liveMeta.result) +
            ' list.current_minute=' + JSON.stringify(g.current_minute) +
            ' list.result=' + JSON.stringify(g.result)
          );
        }
        const apiStatus = (liveMeta && liveMeta.apiStatus) != null ? liveMeta.apiStatus : g.api_status;
        // Prefer the country-accurate key resolved from the real league_id
        // (set during the last full import); if that's missing, try matching
        // the live feed's own league text against every real league name/alias
        // seen during the last import (resolveLeagueByName) BEFORE falling
        // back to pure guessing — the live feed and prematch endpoint don't
        // always agree on naming for the same league (e.g. "England Premier
        // League" vs "Premier League"), and guessing from the raw text alone
        // used to create a second, wrongly-named duplicate of an already-known
        // league instead of landing on its real name.
        const resolvedLeague = (g.league_id != null && leagueById.get(String(g.league_id))) || resolveLeagueByName(g.league);
        const prev = await upsertMatch(ev, resolvedLeague ? resolvedLeague.key : leagueKeyFromCountry(null, g.league || ''), 'LIVE', score, { minute: minute, apiStatus: apiStatus }, resolvedLeague ? { id: resolvedLeague.id, countryId: resolvedLeague.countryId } : undefined);
        if (isLateScoreChange(prev, score)) console.warn('[late-score] ' + ev.id + ' (' + g.home_team + ' - ' + g.away_team + ') was closed on ' + prev.live_home_score + '-' + prev.live_away_score + ' but the provider lists it again at ' + minute + ' with ' + score.home + '-' + score.away + ' (live_status=' + JSON.stringify(prev.live_status) + ')');
        await reviveWronglyClosedMatch(ev.id, { minute, score }).catch((err) => console.error('[london365] revive ' + g.id + ' failed:', err.message));
        await recordGoalIfChanged(ev, score, minute, prev);
        gamesSynced++;
      } catch (err) {
        console.error('[london365] live game ' + g.id + ' failed to process (skipping, sync continues):', err.message);
      }
    };
    // Bounded parallelism instead of one-by-one: with dozens of live games a
    // strictly sequential pass (a detail request + DB write each, retries with
    // backoff on provider hiccups) outlasts the 30s interval, so games late in
    // the list were refreshed rarely -> no minute / stale locked odds.
    await runPool(games, liveConcurrencyFor(games.length), processGame);
  }

  // End detection: a cached LIVE l365 match no longer in the live feed has
  // finished — settle it with the last known score so the final result
  // shows on the right of the card. Three independent triggers (any one
  // is enough):
  //  1. Missing from the live feed for 2 consecutive sync cycles
  //     (~30-60s, including the very first cycle right after boot/restart)
  //     — this is what makes a server restart converge fast: fetched_at
  //     alone can still look "recent" right after boot even if the match
  //     actually finished while the process was down.
  //  2. It hasn't been updated (fetched_at) in 8+ minutes — catches a
  //     match that vanished from the feed at ANY real-game-time (45+2',
  //     90+5', extra time...) even during steady-state operation, in case
  //     the 2-cycle check above ever misses (e.g. a live-loop error skips
  //     a cycle for this game specifically).
  //  3. Kickoff was >2.5h ago — pure safety net for the rare case a match
  //     was somehow never freshly fetched at all (fetched_at stuck at
  //     import time), so it doesn't wait on triggers 1/2 forever.
  try {
    // Nothing is (or could be) LIVE => nothing to end. Skipping the SELECT is
    // what lets the database stay idle overnight / between matchdays so Neon
    // can auto-suspend compute. hasKnownLiveMatches() is fail-open (true)
    // until the tracker has been loaded from the DB once.
    if (!hasKnownLiveMatches()) {
      bump('endDetection.skipped_idle');
      throw SKIP_END_DETECTION;
    }
    bump('endDetection.ran');
    const endQueryStartedAt = Date.now();
    const { rows } = await pool.query(
      "SELECT id, home_team, away_team, league, live_home_score, live_away_score, live_minute, live_status, live_minute_updated_at, start_time, fetched_at, rt_home, rt_away FROM matches_cache WHERE id LIKE 'l365-%' AND status = 'LIVE'"
    );
    retainLiveKnown(rows.map((r) => r.id), endQueryStartedAt);
    for (const row of rows) {
      // Flashscore (fsPhase.js / fsDecision.js): finished there + the same fixture + our score = closed now; still playing there = no clock-based
      // or feed-based close. No information (not linked, stale, not verified) = the rules below as before.
      const fsd = fsDecision(row, getFsPhase(row.id));
      if (fsd.action === 'close') {
        try { await finishLiveRow(row, fsd.home, fsd.away, fsd.fromFlashscore ? 'Flashscore says finished, our feed was silent/behind, settled on the Flashscore score' : 'Flashscore says finished, settled', { writeScore: Boolean(fsd.fromFlashscore) }); bump('endDetection.flashscore_finished'); }
        catch (err) { console.error('[london365] Flashscore close of ' + row.id + ' failed:', err.message); }
        continue;
      }
      if (fsd.action === 'mismatch' && (fsMismatchLogged.get(row.id) !== fsd.ours + '|' + fsd.theirs)) {
        fsMismatchLogged.set(row.id, fsd.ours + '|' + fsd.theirs);
        if (fsMismatchLogged.size > 500) fsMismatchLogged.clear();
        console.warn('[fs-status] ' + row.id + ' finished on Flashscore with ' + fsd.theirs + ' but ours is ' + fsd.ours + ': not closed on it');
      }
      // A match the provider still lists as live long after it must have ended is over in practice (see isOverdueLive):
      // treat it like one that left the feed so its tickets close.
      const overdue = isOverdueLive(row);
      if (liveIds.has(row.id) && !overdue) {
        missedLiveCycles.delete(row.id);
        missingSinceById.delete(row.id);
        // Penalties / clock stopped at full time: the 90 minutes are over although the match is still listed, settle on them.
        const frozenSince = trackClock(clockSeen, row.id, row.live_minute);
        const fullTimeSeen = fullTimeWasSeen(row.id);
        const fsKeep = fsd.action === 'keep'; // Flashscore: extra time or penalties are being played
        // Only the frozen clock says it is over, Flashscore says it is still being played: wait.
        const frozenOnly = !fullTimeSeen && !SHOOTOUT_STATUSES.has(String(row.live_status || '').toUpperCase().trim());
        if (fsd.action === 'hold' && frozenOnly) { bump('endDetection.held_flashscore'); continue; }
        if (fsKeep || isRegularTimeFinished(row, { frozenSince, fullTime: fullTimeSeen })) {
          const home = Number(row.live_home_score), away = Number(row.live_away_score);
          // The provider offers penalty-shootout markets: settle the 90 minutes but keep the match LIVE until the shootout is over.
          // Only a LEVEL score can go to penalties, and only while the feed is alive: no shootout activity for SHOOTOUT_MAX_SILENT_MIN
          // (default 25) minutes after the final whistle = give up and close like any other match (tickets of the shootout stay PENDING).
          const keptSince = keptLiveForShootout.get(row.id);
          const silentTooLong = keptSince != null && Date.now() - Math.max(keptSince, lastShootoutActivity(row.id)) > SHOOTOUT_MAX_SILENT_MS;
          if (fsKeep || (!silentTooLong && home === away && (keptSince != null || await hasShootoutMarkets(row.id)))) {
            if (keptSince == null) {
              keptLiveForShootout.set(row.id, Date.now());
              try {
                await settleMatch(row.id, home, away, { keepLive: true });
                console.log('[london365] regular time over, 90-minute legs settled, match kept live for the shootout ' + row.id + ' ' + home + '-' + away);
              } catch (err) { keptLiveForShootout.delete(row.id); console.error('[london365] keep-live settle ' + row.id + ' failed:', err.message); }
            }
            continue;
          }
          try {
            await pool.query("UPDATE matches_cache SET live_status = 'ended' WHERE id = $1 AND live_status IS DISTINCT FROM 'ended'", [row.id]);
            await settleMatch(row.id, home, away);
            pushMatchEnded(row.id, { homeScore: home, awayScore: away });
            forgetLiveState(row.id);
            unsubscribeGameDetails(row.id);
            noteMatchStatus(row.id, 'FINISHED');
            forgetLiveRow(row.id);
            clockSeen.delete(row.id);
            forgetFullTime(row.id);
            keptLiveForShootout.delete(row.id);
            bump('endDetection.regular_time_over');
            console.log('[london365] regular time over, settled ' + row.id + ' ' + home + '-' + away + ' (live_status=' + JSON.stringify(row.live_status) + ' minute=' + JSON.stringify(row.live_minute) + ')');
          } catch (err) {
            console.error('[london365] regular-time settle ' + row.id + ' failed:', err.message);
          }
        }
        continue;
      }
      if (!missingSinceById.has(row.id)) missingSinceById.set(row.id, Date.now());
      if (!overdue && holdForStoppageTime({ liveMinute: row.live_minute, missingSince: missingSinceById.get(row.id) })) {
        bump('endDetection.held_stoppage');
        continue;
      }
      if (fsd.action === 'hold' || fsd.action === 'keep') { bump('endDetection.held_flashscore'); continue; } // still playing on Flashscore: not over
      const misses = (missedLiveCycles.get(row.id) || 0) + 1;
      missedLiveCycles.set(row.id, misses);
      const shouldSettle = overdue || shouldSettleMissingLiveMatch({
        consecutiveMisses: misses, fetchedAt: row.fetched_at, startTime: row.start_time,
      });
      if (!shouldSettle) continue;
      const tv = await endTwinVerdictFor(row);
      if (tv.action === 'wait') {
        bump('endDetection.deferred_twin');
        if (shouldLogMissingLive('twin:' + row.id)) console.warn('[london365] ' + row.id + ' not closed: its in-play twin is still playing or has no final score yet');
        continue;
      }
      missedLiveCycles.delete(row.id);
      missingSinceById.delete(row.id);
      if (tv.action === 'twin') {
        await pool.query("UPDATE matches_cache SET live_status = 'ended', live_home_score = $2, live_away_score = $3 WHERE id = $1", [row.id, tv.home, tv.away]);
        pushMatchEnded(row.id, { homeScore: tv.home, awayScore: tv.away });
        forgetLiveState(row.id);
        unsubscribeGameDetails(row.id);
        try {
          await settleMatch(row.id, tv.home, tv.away);
          noteMatchStatus(row.id, 'FINISHED');
          forgetLiveRow(row.id);
          console.log('[london365] auto-settled ' + row.id + ' ' + tv.home + '-' + tv.away + ' from its twin ' + tv.twinId);
        } catch (err) {
          console.error('[london365] auto-settle ' + row.id + ' failed:', err.message);
        }
        continue;
      }
      if (!hasRealLiveResult(row) && !canSettleFromLiveScore(row) && !overdue && await hadLiveEvidence(row.id)) {
        // It has live events on record: it was playing. Keep it LIVE and look again next cycle (the provider may list it again);
        // the overdue rule closes it for good when it is really over.
        bump('endDetection.deferred_had_live_events');
        if (shouldLogMissingLive('evidence:' + row.id)) console.warn('[london365] ' + row.id + ' left the live feed with no usable score/clock but has live events on record: kept LIVE, not closed');
        continue;
      }
      if (!hasRealLiveResult(row) && !canSettleFromLiveScore(row)) {
        // Never had a real score/clock: close it (it leaves every LIVE list) but do
        // NOT settle bets with an invented 0-0 -- they stay PENDING for the admin.
        await pool.query("UPDATE matches_cache SET status = 'FINISHED', live_status = 'ended' WHERE id = $1 AND status = 'LIVE'", [row.id]);
        pushMatchEnded(row.id, {});
        forgetLiveState(row.id);
        unsubscribeGameDetails(row.id);
        noteMatchStatus(row.id, 'FINISHED');
        forgetLiveRow(row.id);
        console.warn('[london365] ' + row.id + ' left the live feed without ever having a score/clock -- closed WITHOUT settling bets (settle manually if any are pending)'
          + ' [state at closing: minute=' + JSON.stringify(row.live_minute) + ' score=' + JSON.stringify(row.live_home_score) + '-' + JSON.stringify(row.live_away_score) + ' live_status=' + JSON.stringify(row.live_status) + ' start=' + row.start_time + ' misses=' + misses + ' fetched_at=' + row.fetched_at + ']');
        continue;
      }
      // Missing from the live list is not proof that it is over (a provider hiccup
      // drops games for a cycle or two): never settle on the score of a match whose
      // clock has not reached the end. It stays LIVE and is looked at again next cycle.
      if (!canSettleFromLiveScore(row)) {
        bump('endDetection.deferred_not_over');
        if (shouldLogMissingLive('end:' + row.id)) console.warn('[london365] ' + row.id + ' left the live feed but is NOT settled yet: ' + explainSettleBlock(row));
        continue;
      }
      const home = row.live_home_score ?? 0;
      const away = row.live_away_score ?? 0;
      await pool.query("UPDATE matches_cache SET live_status = 'ended' WHERE id = $1", [row.id]);
      pushMatchEnded(row.id, { homeScore: home, awayScore: away });
      forgetLiveState(row.id);
      unsubscribeGameDetails(row.id);
      try {
        await settleMatch(row.id, home, away);
        noteMatchStatus(row.id, 'FINISHED');
        forgetLiveRow(row.id);
        console.log('[london365] auto-settled ' + row.id + ' ' + home + '-' + away);
      } catch (err) {
        console.error('[london365] auto-settle ' + row.id + ' failed:', err.message);
      }
    }
  } catch (err) {
    if (err !== SKIP_END_DETECTION) console.error('[london365] end detection failed:', err.message);
  }

  // Kept in memory (was a kv_store write every 30s, 24/7, purely for the
  // admin status page). getLondon365Status() reads this first.
  pruneDetailAt(new Set(Array.from(liveIds, (id) => String(id).replace(/^l365-/, ''))));
  noteLiveSyncCompleted();
  void runFeedWatch();
  void closeAbandonedLive();
  if (liveSeen) console.log('[london365] live cycle: ' + gamesSynced + '/' + liveSeen + ' games synced, ' + detailFailures + ' detail fetch failures, ' + detailFetched + ' full refreshes, ' + noMinute + ' without minute, ' + noScore + ' without score, ' + noOdds + ' without odds');
  return { games: gamesSynced };
}
// Backstop (abandonedLive.js): a record still LIVE after MAX_LIVE_HOURS is over whatever the provider's list says. Every 5 minutes, at most 20 rows.
let lastAbandonedSweep = 0;
async function closeAbandonedLive() {
  const nowMs = Date.now();
  if (nowMs - lastAbandonedSweep < 5 * 60 * 1000) return;
  lastAbandonedSweep = nowMs;
  try {
    const { rows } = await pool.query(
      "SELECT id, home_team, away_team, start_time FROM matches_cache WHERE status = 'LIVE' AND start_time_tz(start_time) < NOW() - ($1::text || ' hours')::interval LIMIT 20", [String(MAX_LIVE_HOURS)]);
    for (const row of rows || []) {
      const t = Date.parse(row.start_time);
      if (!Number.isFinite(t)) continue;
      const { rows: cands } = await pool.query(
        "SELECT id, home_team, away_team, start_time, status, result_home, result_away FROM matches_cache WHERE id LIKE 'l365-%' AND id <> $1 AND status = 'FINISHED' AND start_time_tz(start_time) BETWEEN $2::timestamptz AND $3::timestamptz",
        [row.id, new Date(t - 20 * 60000).toISOString(), new Date(t + 20 * 60000).toISOString()]);
      const pick = pickFinishedTwin(row, cands || []);
      try {
        if (pick) {
          await pool.query("UPDATE matches_cache SET live_status = 'ended', live_home_score = $2, live_away_score = $3 WHERE id = $1", [row.id, pick.home, pick.away]);
          await settleMatch(row.id, pick.home, pick.away);
          console.log('[london365] abandoned LIVE record ' + row.id + ' closed ' + pick.home + '-' + pick.away + ' from its finished twin ' + pick.twinId);
        } else {
          await pool.query("UPDATE matches_cache SET status = 'FINISHED', live_status = 'ended' WHERE id = $1 AND status = 'LIVE'", [row.id]);
          console.warn('[london365] abandoned LIVE record ' + row.id + ' (' + row.home_team + ' - ' + row.away_team + ') closed WITHOUT a result: no finished twin (any ticket stays pending for the owner)');
        }
        pushMatchEnded(row.id, pick ? { homeScore: pick.home, awayScore: pick.away } : {});
        forgetLiveState(row.id);
        unsubscribeGameDetails(row.id);
        noteMatchStatus(row.id, 'FINISHED');
        forgetLiveRow(row.id);
        missedLiveCycles.delete(row.id);
      } catch (err) { console.error('[london365] closing abandoned LIVE record ' + row.id + ' failed:', err.message); }
    }
  } catch (err) { console.error('[london365] abandoned LIVE sweep failed:', err.message); }
  try { await reconcileFinishedGoals(); } catch (err) { console.error('[goal-reconcile] failed:', err.message); }
}
export let liveTimer = null;
export function startLondon365LiveLoop() {
  if (!ENABLED || liveTimer) return;
  liveTimer = setInterval(function () {
    syncLondon365Live().catch(function (err) {
      console.error('[london365] live sync failed:', err.message);
    });
  }, LIVE_INTERVAL_MS);
  if (liveTimer.unref) liveTimer.unref();
  setTimeout(function () {
    syncLondon365Live().catch(function (err) {
      console.error('[london365] initial live sync failed:', err.message);
    });
  }, 5000);
  console.log('[london365] live loop started, every ' + LIVE_INTERVAL_MS + 'ms (sports: ' + (SPORTS_RAW === 'all' ? 'all discovered' : SPORTS_RAW) + ')');
}
