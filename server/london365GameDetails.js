// Consumer for the LondonPro365 "gamedetails" live-match-detail feed
// (separate socket from the odds/coefs one in london365Socket.js — see
// startLondon365GameDetailsSocket there).
//
// FIELDS VERIFIED AGAINST REAL PROVIDER OUTPUT (per the site owner's own
// captured update sequences — not guessed):
//   EID        -> the game id (matches matches_cache.id = 'l365-' + EID)
//   SC         -> "home-away" score, e.g. "1-2"
//   H / A      -> home / away team name
//   YC1 / YC2  -> yellow card count, home / away
//   RC1 / RC2  -> red card count, home / away
//   T          -> a per-EID counter that increases with most updates
//                 (2921 -> 2922 -> 2924 -> ...) within a single match's
//                 lifetime. IMPORTANT: production data has also shown T
//                 (and the score!) going BACKWARDS for the same EID over
//                 time -- the most plausible explanation is the provider
//                 reusing an EID for a later, unrelated match/session once
//                 the earlier one is done with it. So T is used only as a
//                 same-session de-dup/ordering key, and a DECREASE is
//                 treated as "this EID has moved on to a new session" (see
//                 applyGameDetails below) rather than assumed to always
//                 mean a stale duplicate. Its exact underlying meaning
//                 (tick? server timestamp?) is still NOT confirmed, so it
//                 is never displayed or treated as a minute.
//
// FIELDS DELIBERATELY NOT MAPPED (no confirmed meaning — see instructions):
//   H1-H8, A1-A8, XY, PG, AM, TA, TT, Pj, S, KC1, KC2, TC1, TC2, VC
//   These are kept verbatim on the in-memory state under `raw` for future
//   analysis, but never surfaced as "minute", "possession", "position",
//   etc. Inventing a mapping for these would violate the one hard
//   requirement of this feature (no fabricated live data).
//
// LIVE MINUTE: the site already has a verified minute source — the
// existing REST/odds-socket pipeline writes matches_cache.live_minute
// (see london365.js). That column is used as-is here as the source of
// truth for logging; this module never derives a minute from the
// unverified fields above.

import { halfSql } from './eventHalf.js';
import { recordVcSample, recordVcChange, getRecentVc } from './vcSampler.js';
import { buildTeamIndex, normTeam, resolveTeamsFuzzy } from './teamIndex.js';
import pool from './db.js';
import { pushCardEvent, pushLiveTick } from './ws.js';
import { recordGoalIfChanged, eventMinuteFromClock } from './london365.js';
import { parseGameDetails } from './gameDetailsParser.js';
// Bare integer > 130 is a clock in SECONDS ("1776" = 29:36), not a minute.
function normalizeLiveMinute(minute) {
  const str = minute == null ? '' : String(minute).trim();
  if (/^\d+$/.test(str) && Number(str) > 130) {
    const t = Number(str);
    return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
  }
  return minute ?? null;
}
import { decodeLiveAction, makeAction } from './liveAction.js';
import { isTrackedGame, getLiveRow, setLiveRow, forgetLiveRow, __resetLiveTrackerForTests } from './liveTracker.js';
import { bump } from './feedStats.js';
import { captureHalfTimeScore } from './halfTime.js';
import { observeVcFrame } from './vcDeltaSampler.js';
import { isHalfTimeLatched, enterHalfTime, maybeReleaseHalfTime, __resetHalfTimeLatchForTests } from './halfTimeLatch.js';
import { queueClockWrite } from './clockWrites.js';
import { sampleFeedKeys, recordEventFrame } from './feedKeySampler.js';
import { announceGoalIfChanged, clearGoalAnnounced } from './goalAnnouncer.js';
import { noteFullTime, fullTimeWasSeen } from './regularTimeClose.js';
import { applyShootoutCode } from './shootout.js';
import { saveShootout, settleShootoutLegs } from './shootoutStore.js';
import { recomputeBetStatus, settleMatch } from './matchSettlement.js';
import { setPenaltyLock, clearPenaltyLock, releasesPenaltyLock, __resetPenaltyLockForTests } from './penaltyLock.js';
export { parseGameDetails };

function parseScore(sc) {
  const m = /^(\d+)\s*-\s*(\d+)$/.exec(String(sc || '').trim());
  if (!m) return null;
  return { home: Number(m[1]), away: Number(m[2]) };
}

// EID -> { t, yc1, yc2, rc1, rc2 } last-seen verified values, purely
// in-memory (per instructions: live state belongs in memory, not a DB
// round-trip per tick). Resets on restart, which just means the very next
// real change after a restart is treated as "first seen" instead of a
// diff — never produces a false card duplicate.
// How often a quiet match's live_statistics.updated_at is refreshed (must stay well under the 60 s stale limit
// the live-detail endpoint applies, see STATS_STALE_MS in routes/matches.js).
const STATS_HEARTBEAT_MS = 20000;
const lastSeen = new Map();
// EID -> last-touched timestamp, for ALL eids (matched or not) — used only
// by pruneStaleLiveState below to bound the maps' growth over time.
const lastTouched = new Map();
const unknownEidWarned = new Set();
// EID -> last {minute, homeScore, awayScore, ts} actually sent over the
// 'live' WS broadcast. applyGameDetails runs ~1/sec per live match from
// the provider feed, but minute/score rarely change that often (minute
// only moves via the separate 30s REST loop; score only on a goal) —
// broadcasting every single tick to every connected client regardless
// was pure wasted outbound bandwidth on a metered host (this was the
// single biggest driver once the REST poll fallback was already cut down
// and the frontend moved off this host). RESYNC_MS still forces an
// occasional re-send even with no change, as a safety net against a
// client missing a message, just far less often than 1/sec.
const lastBroadcast = new Map();
// Matches whose clock we derive from the provider's T (seconds) because the
// REST feed carries no minute for them, and when we last persisted it.
const derivedClock = new Map();
const DERIVED_CLOCK_WRITE_MS = 15000;
let lastPruneAt = 0;
let pruneRuns = 0;
const PRUNE_MIN_INTERVAL_MS = 30000;
// The clock (with seconds) is re-sent at least this often even when nothing else changed, so the
// seconds on every screen are re-anchored to the provider's T every few seconds, not every 15.
const LIVE_TICK_RESYNC_MS = 5000;
// How long the last decoded pitch action (corner, attack, penalty, ...) stays on the
// pitch when the following messages carry no (decodable) VC. The provider's own
// pitch keeps showing the last action until the NEXT one arrives; clearing it after a few seconds
// made it flash ("it shows once and goes away until the next websocket"). So it is held until a
// newer action replaces it; this is only the safety cap for a feed that goes quiet (default 15 min).
const ACTION_HOLD_MS = Number(process.env.LIVE_ACTION_HOLD_MS) > 0 ? Number(process.env.LIVE_ACTION_HOLD_MS) : 900000;
// VC codes we could not decode, logged once each so they can be labelled in
// liveAction.js (never guessed). Bounded so a noisy feed cannot grow it.
const unmappedVcSeen = new Set();
// matchId -> { active, at }: whether the previous message of this match already showed the penalty
// code (VC x1236), and when the last PENALTY event was logged. A penalty is logged once per
// occurrence (the code may repeat on several ticks), never per tick.
const penaltyState = new Map();
const PENALTY_STATE_CAP = 2000;
const PENALTY_REPEAT_GUARD_MS = 90000;
const UNMAPPED_VC_CAP = 200;

// Test-only: clears in-memory state between test cases so each test is
// independent (lastSeen/lastBroadcast are intentionally module-level, not
// per-call, in production — see comments above).
// Newest tick sent for a match (minute with seconds, its server stamp, score, HT/1H/2H status).
export function getLatestLiveTick(matchId) {
  return lastBroadcast.get(matchId) || null;
}

export function __resetLiveStateForTests() {
  lastPruneAt = 0;
  pruneRuns = 0;
  unmappedVcSeen.clear();
  __resetLiveTrackerForTests(); // also clears the live row cache
  __resetHalfTimeLatchForTests();
  lastSeen.clear();
  lastBroadcast.clear();
  derivedClock.clear();
  penaltyState.clear();
  __resetPenaltyLockForTests();
  unknownEidWarned.clear();
  lastTouched.clear();
  teamIndex = { at: 0, map: new Map(), rows: [] };
  fuzzyMemo.clear();
}

// MEMORY LEAK FIX: lastSeen/lastBroadcast/unknownEidWarned are module-level
// maps keyed by EID that only ever grew — nothing removed an entry once its
// match finished, so every match ever seen live stayed in memory for the
// life of the process. Called from the two places in london365.js that
// confirm a match has ended.
export function forgetLiveState(eid) {
  const id = String(eid || '').replace(/^l365-/, '');
  if (!id) return;
  lastSeen.delete(id);
  lastBroadcast.delete(id);
  derivedClock.delete(id);
  derivedClock.delete('l365-' + id);
  unknownEidWarned.delete(id);
  lastTouched.delete(id);
  forgetLiveRow(id);
  clearGoalAnnounced(id);
}

// MEMORY LEAK FIX #2: forgetLiveState above only ever runs for matches we
// actually imported (called from london365.js when one of THOSE ends). The
// gamedetails socket, however, is a GLOBAL feed — it pushes updates for
// every live match on the provider worldwide, most of which never match
// anything in matches_cache (different country/league — see
// LONDON365_ONLY_COUNTRIES). Every one of those "unknown" EIDs still hit
// the `lastSeen.set(eid, ...)` / `unknownEidWarned.add(eid)` lines below,
// and since forgetLiveState never fires for an EID we never imported, both
// maps grew without bound for the entire life of the process — this is
// what was actually behind the "JavaScript heap out of memory" crash
// (confirmed hitting the heap limit ~9 minutes after boot in production
// logs), not any single large object. This sweep is the backstop for that:
// called on an interval (see startStaleLiveStateSweep), it drops any EID
// (matched or not) not touched in STALE_AFTER_MS, which is far longer than
// any real match (including extra time/penalties) could plausibly still be
// live, so a genuinely in-progress match is never affected.
const STALE_AFTER_MS = 4 * 60 * 60 * 1000; // 4 hours
export function pruneStaleLiveState(now = Date.now(), staleAfterMs = STALE_AFTER_MS) {
  let pruned = 0;
  for (const [eid, ts] of lastTouched) {
    if (now - ts >= staleAfterMs) {
      lastSeen.delete(eid);
      unknownEidWarned.delete(eid);
      lastTouched.delete(eid);
      pruned++;
    }
  }
  for (const [matchId, entry] of lastBroadcast) {
    if (entry && now - entry.ts >= staleAfterMs) lastBroadcast.delete(matchId);
  }
  if (pruned) console.log(`[live] pruned ${pruned} stale in-memory EID entries (heap leak guard)`);
  return pruned;
}

let staleSweepTimer = null;
export function startStaleLiveStateSweep(intervalMs = 2 * 60 * 1000) {
  if (staleSweepTimer) return staleSweepTimer;
  staleSweepTimer = setInterval(() => pruneStaleLiveState(), intervalMs);
  if (staleSweepTimer.unref) staleSweepTimer.unref();
  return staleSweepTimer;
}


// EIDs to drop unconditionally, before any tracking/DB work at all --
// confirmed junk on this feed (e.g. a virtual/simulated fixture that isn't
// a real match and was sending updates several times a second, see the
// heap-OOM fix above). Not the same mechanism as unknownEidWarned (which
// still does one DB lookup and keeps a per-EID memory entry) -- this list
// is checked FIRST and the EID never touches lastSeen/lastTouched/the DB
// at all, so it costs nothing no matter how fast it bursts.
// 58729560: confirmed junk (a virtual/simulated fixture, several updates a
//   second) -- see the fast-heap-OOM fix this originally shipped with.
// 52628036: this one went back and forth (blocked, then unblocked on the
//   theory its T counter climbed steadily like one real match). Turns out
//   that was wrong -- capturing this EID's raw feed for longer shows AT
//   LEAST 5 distinct, unrelated real matches (different team pairs, e.g.
//   "FC Agniputhra v South United" alongside several women's internationals
//   like "China PR (W) v Philippines (W)") all tagged with this exact same
//   EID, cycling within the same few seconds. The provider is multiplexing
//   several real matches onto one EID -- our data model can only ever
//   attach updates to a single matches_cache row per id, so this EID can
//   never be correctly attributed to any one of them regardless of how
//   it's handled, and it's high enough traffic to be worth dropping
//   outright rather than silently mis-serving whichever match happens to
//   win the race.
const BLOCKED_EIDS = new Set(['58729560']);
// 52628036 is not a match id: the provider sends the details of several
// different live matches under this one EID (captures: Hapoel Tel Aviv v
// Hapoel Haifa, then Zaglebie Lubin II v Gornik Polkowice, ...). Applying it
// by EID would mix matches, and it never matches a l365-<gameId> row, so it
// used to be dropped. Instead the real match is found from the H/A team
// names in the message against the LIVE matches we hold; a message whose
// teams match no single live match (or match two) is dropped.
const TEAM_RESOLVED_EIDS = new Set(['52628036']);
const TEAM_INDEX_TTL_MS = 10000;
let teamIndex = { at: 0, map: new Map(), rows: [] };
// Results of the fuzzy fallback, kept 60 s: the multiplexed feed repeats the same few team pairs many times a second.
const fuzzyMemo = new Map(); // "h|a" -> { at, id }
async function resolveGameIdByTeams(h, a) {
  const now = Date.now();
  if (now - teamIndex.at > TEAM_INDEX_TTL_MS) {
    try {
      const { rows } = await pool.query(
        "SELECT id AS game_id, home_team AS h, away_team AS a, live_minute, live_minute_updated_at, live_home_score, live_away_score FROM matches_cache WHERE id LIKE 'l365-%' AND status = 'LIVE'"
      );
      teamIndex = { at: now, map: buildTeamIndex(rows), rows };
    } catch (err) {
      teamIndex = { at: now - TEAM_INDEX_TTL_MS + 2000, map: teamIndex.map, rows: teamIndex.rows }; // retry in ~2s, keep old index
    }
  }
  const exact = teamIndex.map.get(normTeam(h) + '|' + normTeam(a));
  if (exact !== undefined) return exact || null; // null = genuinely ambiguous: never guessed at
  const key = h + '|' + a;
  const memo = fuzzyMemo.get(key);
  if (memo && now - memo.at < 60000) return memo.id;
  const id = resolveTeamsFuzzy(teamIndex.rows || [], h, a);
  if (fuzzyMemo.size > 5000) fuzzyMemo.clear();
  fuzzyMemo.set(key, { at: now, id });
  return id;
}
const TICK_LOG = process.env.LONDON365_GAMEDETAILS_TICK_LOG === '1';

// Provider ticks arrive about once a second per match while each tick awaits
// several DB round trips, so two ticks of one match can overlap and both see
// the same card/corner baseline -- the cause of duplicated events. Ticks of
// one match are therefore processed one after another.
const detailChains = new Map();
// The derived clock is "mm:ss" and changes EVERY second; comparing it whole made
// every ~1/sec provider message a broadcast to every client (80 live matches =
// ~80 messages/s per connected client, each re-mapping the whole match list).
// Clients tick the clock themselves from the last anchor, so a broadcast is only
// due when the WHOLE minute changes (or on the periodic resync that re-anchors).
// "mm:ss" from the provider's game clock in seconds (T), or null when it is not a usable clock.
export function clockFromSeconds(t) {
  if (!Number.isFinite(t) || t <= 0 || t >= 8 * 3600) return null;
  return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
}
// The clock to show when we also hold a minute from the REST/odds feed: T when it is the same clock
// just fresher (not behind the stored minute by more than 5 s, not ahead by more than 3 min), else
// null = keep the stored minute (the two clocks disagree: a period restart, stoppage labels like
// "45+", a bad value). Without a stored minute T is used as is.
export function pickProviderClock(storedMinute, t) {
  const fresh = clockFromSeconds(t);
  if (!fresh) return null;
  const stored = String(normalizeLiveMinute(storedMinute) ?? '').trim();
  if (!stored) return fresh;
  const m = stored.match(/^(\d+)(?::(\d{1,2}))?/);
  if (!m) return null;
  const ahead = Math.floor(t) - (Number(m[1]) * 60 + (m[2] ? Number(m[2]) : 0));
  return ahead >= -5 && ahead <= 180 ? fresh : null;
}

function minuteBucket(m) {
  const mm = String(m ?? '').match(/^(\d+):\d{2}$/);
  return mm ? mm[1] : m;
}

// Fingerprint of everything on a message that can change what the pitch shows.
function actionSignature(attrs) {
  return [attrs.VC, attrs.C1, attrs.C2, attrs.H2, attrs.H3, attrs.H4, attrs.A2, attrs.A3, attrs.A4]
    .map((v) => (v == null ? '' : String(v)))
    .join('|');
}

const seenUnknownFlags = new Set();

// ---- Corner events the provider took back ----
// Corner rows are written from every increase of the provider's live counter (C1/C2) and are never removed, so a counter that is
// raised by mistake and later corrected downwards (Madryn - Colon 19.12: +1 from half-time to the end, final 9 corners, log 10) left
// an extra corner in the log, and settlement takes the HIGHER of counter and log. When the counter stays BELOW the highest logged
// corner of a side for CORNER_RETRACT_HOLD_SEC (default 90 s, so a one-message glitch changes nothing), the rows above the counter
// are removed. CORNER_RETRACT=0 switches it off. Never to 0, never on a message without the corner fields.
const RETRACT_ON = process.env.CORNER_RETRACT !== '0';
const RETRACT_HOLD_MS = Math.max(15000, (Number(process.env.CORNER_RETRACT_HOLD_SEC) || 90) * 1000);
const RETRACT_CHECK_MS = 30000;
const retractSeen = new Map(); // matchId|team -> { count, since }
const retractChecked = new Map(); // matchId -> last check (ms)
export function retractDecision(top, counts, seen, matchId, now, holdMs = RETRACT_HOLD_MS, allowZero = false) {
  const out = [];
  if (seen.size > 2000) seen.clear();
  for (const team of ['home', 'away']) {
    const key = matchId + '|' + team;
    const logged = Number(top && top[team]) || 0;
    const c = Number(counts && counts[team]);
    // To zero only for a single logged row (one phantom corner / card); a counter that restarts at 0 must never wipe a longer log.
    if (!Number.isFinite(c) || c < 0 || !(logged > c) || (c === 0 && (!allowZero || logged > 1))) { seen.delete(key); continue; }
    const w = seen.get(key);
    if (!w || w.count !== c) { seen.set(key, { count: c, since: now }); continue; }
    if (now - w.since >= holdMs) { out.push({ team, keep: c, was: logged }); seen.delete(key); }
  }
  return out;
}
async function retractCorners(matchId, c1, c2, now) {
  if (!RETRACT_ON) return;
  if (now - (retractChecked.get(matchId) || 0) < RETRACT_CHECK_MS) return;
  if (retractChecked.size > 2000) retractChecked.clear();
  retractChecked.set(matchId, now);
  try {
    const { rows } = await pool.query(
      "SELECT team, MAX(NULLIF(regexp_replace(detail, '[^0-9]', '', 'g'), '')::int) AS top FROM match_events WHERE match_id = $1 AND type = 'CORNER' GROUP BY team", [matchId]);
    const top = {};
    for (const r of rows || []) top[r.team] = Number(r.top) || 0;
    for (const d of retractDecision(top, { home: c1, away: c2 }, retractSeen, matchId, now, RETRACT_HOLD_MS, true)) {
      const del = await pool.query(
        "DELETE FROM match_events WHERE match_id = $1 AND type = 'CORNER' AND team = $2 AND NULLIF(regexp_replace(detail, '[^0-9]', '', 'g'), '')::int > $3", [matchId, d.team, d.keep]);
      console.log('[corner-retract] ' + matchId + ' ' + d.team + ' ' + d.was + ' -> ' + d.keep + ' (provider counter went down, ' + (del.rowCount || 0) + ' row(s) removed)');
    }
  } catch { /* housekeeping only: never affects the live feed */ }
}

// Same for cards: YC/RC rows are written when the provider's counter rises. A red that the provider raised and took back (Sunderland - Crystal Palace
// 20.12: RC2 0 -> 1 at 40', then 0 again; a manager's card) stayed in the log and the 3-source vote then held the legs open for good. Here a counter
// that stays below the highest logged card of that type and side for the same hold time removes the rows above it (a card counter MAY go back to 0).
// Only for fields present in the message; CORNER_RETRACT=0 switches it off too. No player names are used.
async function retractCards(matchId, counts, now) {
  if (!RETRACT_ON) return;
  const ck = matchId + '#cards';
  if (now - (retractChecked.get(ck) || 0) < RETRACT_CHECK_MS) return;
  if (retractChecked.size > 2000) retractChecked.clear();
  retractChecked.set(ck, now);
  try {
    // only while the match is live: after the whistle the provider may reset or drop its counters, which must never erase the log
    const live = await pool.query("SELECT 1 FROM matches_cache WHERE id = $1 AND status = 'LIVE'", [matchId]);
    if (!live.rows || !live.rows.length) return;
    for (const type of ['YELLOW_CARD', 'RED_CARD']) {
      const c = counts[type];
      if (!c) continue;
      const { rows } = await pool.query(
        "SELECT team, MAX(NULLIF(regexp_replace(detail, '[^0-9]', '', 'g'), '')::int) AS top FROM match_events WHERE match_id = $1 AND type = $2 GROUP BY team", [matchId, type]);
      const top = {};
      for (const r of rows || []) top[r.team] = Number(r.top) || 0;
      for (const d of retractDecision(top, c, retractSeen, matchId + '#' + type, now, RETRACT_HOLD_MS, true)) {
        const del = await pool.query(
          "DELETE FROM match_events WHERE match_id = $1 AND type = $2 AND team = $3 AND NULLIF(regexp_replace(detail, '[^0-9]', '', 'g'), '')::int > $4", [matchId, type, d.team, d.keep]);
        console.log('[card-retract] ' + matchId + ' ' + type + ' ' + d.team + ' ' + d.was + ' -> ' + d.keep + ' (provider counter went down, ' + (del.rowCount || 0) + ' row(s) removed)');
      }
    }
  } catch { /* housekeeping only: never affects the live feed */ }
}

export function applyGameDetails(raw) {
  const a = parseGameDetails(raw);
  const key = a ? `${a.EID}|${a.H}|${a.A}` : '_';
  const prev = detailChains.get(key) || Promise.resolve();
  const next = prev.then(() => applyGameDetailsNow(raw));
  const tail = next.catch(() => {});
  detailChains.set(key, tail);
  tail.then(() => { if (detailChains.get(key) === tail) detailChains.delete(key); });
  return next;
}

// Insert a card/corner row only if the same one (type, team, running count)
// is not there already.
async function insertEventOnce(matchId, minute, type, team, detail, now) {
  const { rows } = await pool.query(
    'SELECT 1 FROM match_events WHERE match_id = $1 AND type = $2 AND team = $3 AND detail = $4 LIMIT 1',
    [matchId, type, team, detail]
  );
  if (rows && rows.length) return false;
  try {
    await pool.query(
      `INSERT INTO match_events (match_id, minute, type, team, detail, created_at, half) VALUES ($1,$2,$3,$4,$5,$6,${halfSql('$1')})`,
      [matchId, minute, type, team, detail, now]
    );
  } catch {
    // half column not migrated yet: the event must still be logged
    await pool.query(
      `INSERT INTO match_events (match_id, minute, type, team, detail, created_at) VALUES ($1,$2,$3,$4,$5,$6)`,
      [matchId, minute, type, team, detail, now]
    );
  }
  return true;
}

async function applyGameDetailsNow(raw) {
  bump('gamedetails.received');
  const attrs = parseGameDetails(raw);
  sampleFeedKeys('socket.gamedetails', attrs);
  if (!attrs) return;
  let eid = attrs.EID;
  recordEventFrame(eid, attrs); // raw frames of tracked-or-not matches; only those with a real change are kept
  if (BLOCKED_EIDS.has(eid)) return;
  if (TEAM_RESOLVED_EIDS.has(eid)) {
    const gameId = await resolveGameIdByTeams(attrs.H, attrs.A);
    if (!gameId) { bump('gamedetails.dropped_team_unresolved'); return; }
    eid = gameId; // from here on this is the real game id, like any other EID
  }
  // Not a match we hold (different country/league, never imported): drop it
  // here, before it touches the per-EID maps or the database. This is a
  // membership check on an in-memory Set, evaluated on EVERY message, so a
  // game that gets imported later starts being processed immediately (the old
  // per-EID "unknown" verdict below could block it for up to 4 hours).
  // Fail-open until the tracker is loaded, so behaviour is unchanged if the
  // DB was unreachable at boot.
  if (!isTrackedGame(eid)) { bump('gamedetails.dropped_untracked'); return; }
  lastTouched.set(eid, Date.now());
  // Hard backstop against a burst overwhelming the scheduled sweep above:
  // this is a GLOBAL provider feed (every live match worldwide, most
  // never matching anything we imported — see the MEMORY LEAK FIX #2
  // comment), so its volume can spike far faster than a fixed-interval
  // timer can react to. If the map has grown past a sane ceiling, run an
  // immediate aggressive prune (a much shorter threshold than the normal
  // 4h one) right here in the hot path instead of waiting for the next
  // scheduled sweep — this is what actually prevents the heap from
  // filling up between timer ticks during a high-volume burst, which is
  // what a merely-more-frequent interval alone still cannot guarantee.
  // Safety valve against unbounded growth. It used to run on EVERY message once more
  // than 5000 matches were tracked, and each run walks the whole map: O(N) per message,
  // so with ~10,000 live matches the handler collapsed (measured: 39k -> 2k msg/s)
  // while pruning nothing (every entry was fresh). Throttled to once per 30s.
  const pruneNow = Date.now();
  if (lastTouched.size > 5000 && pruneNow - lastPruneAt >= PRUNE_MIN_INTERVAL_MS) {
    lastPruneAt = pruneNow;
    pruneRuns++;
    pruneStaleLiveState(pruneNow, 10 * 60 * 1000);
  }
  const t = Number(attrs.T);
  const prevSeen = lastSeen.get(eid);
  // Tracks the card-count baseline separately from `prevSeen` itself: when
  // the T-decrease branch below resets tracking for this EID (reused id /
  // new match), the OLD match's leftover yellow/red card counts must not
  // be used as the baseline for the new match's first diff — that would
  // either fabricate "cards" for the new match (if its real count is lower
  // than the old leftover) or silently miss its first real card (if the
  // new count doesn't yet exceed the old one).
  let cardBaseline = prevSeen;

  // De-dup / ordering within one EID's session: an EXACT repeat of the
  // last T we saw is the "provider re-sent the identical update" case and
  // is safe to skip outright. A DECREASE, however, is NOT treated as a
  // stale duplicate to discard — production data has shown T (and the
  // score) going backwards for the same EID, most plausibly because the
  // provider reused that EID for a later, unrelated match once the
  // earlier one ended. Silently dropping every update forever after that
  // point (the previous behavior) would freeze a genuinely live new match
  // on this fast socket path indefinitely, since its T would almost never
  // climb back above the old match's peak. So a decrease instead clears
  // this EID's tracking and falls through to processing the update
  // normally, as if seeing this EID for the first time. This is safe even
  // if the decrease is actually just a rare out-of-order duplicate
  // delivery rather than a genuine reuse: recordGoalIfChanged below makes
  // its own idempotency decision from the current DB row, not from this
  // in-memory counter, so re-processing an identical score is still a
  // no-op there either way.
  if (prevSeen && Number.isFinite(t)) {
    // An exact repeat is only skippable when it ALSO carries the same pitch
    // action and counters. A corner/attack often arrives between two clock ticks
    // with the same T as the previous message; dropping it here (the old
    // `t === prevSeen.t` check) meant that action was never read at all.
    if (t === prevSeen.t && prevSeen.sig === actionSignature(attrs)) return;
    if (t < prevSeen.t) {
      lastSeen.delete(eid);
      cardBaseline = null;
      // This EID has (most plausibly) moved on to a new match session --
      // if it was previously marked "unknown" (see MEMORY LEAK FIX #2 /
      // the DB-skip optimization above), that verdict belongs to the OLD
      // session and must not be reused for whatever match this EID
      // represents now, or a genuine match we do track could go silently
      // unmatched for up to 4 hours (until pruneStaleLiveState clears it).
      unknownEidWarned.delete(eid);
    }
  }

  const matchId = 'l365-' + eid;
  // Skip the DB round-trip entirely for an EID we've already confirmed
  // isn't one of ours this run (see the "no matching cached game" log
  // below) -- with the coalescing fix in london365Socket.js this no
  // longer risks unbounded concurrency, but a chatty non-match feed (a
  // virtual/simulated fixture has been observed sending updates several
  // times a SECOND) was still burning a full round-trip to Aiven Postgres
  // per tick for a lookup whose answer cannot change mid-match. Cleared by
  // pruneStaleLiveState like everything else, so a genuine EID reuse still
  // gets a fresh lookup eventually.
  if (unknownEidWarned.has(eid)) {
    lastSeen.set(eid, { t: Number.isFinite(t) ? t : 0, yc1: 0, yc2: 0, rc1: 0, rc2: 0 });
    return;
  }
  // Teams / score / minute for this match, from the short-lived in-memory copy
  // that every writer of those columns keeps current (upsertMatch here and in
  // london365.js, and the score UPDATE below), instead of one SELECT per
  // provider tick (~1/sec per live match). The TTL (see liveTracker.js) bounds
  // how stale it can ever be if some writer were ever missed.
  let row = getLiveRow(matchId);
  if (row) {
    bump('gamedetails.row_cache_hit');
  } else {
    bump('gamedetails.row_select');
    const { rows } = await pool.query(
      'SELECT id, home_team, away_team, live_home_score, live_away_score, live_minute, live_status FROM matches_cache WHERE id = $1',
      [matchId]
    );
    row = rows[0];
    if (row) setLiveRow(matchId, row);
  }
  if (!row) {
    // Game not in our catalog (different country/league than what we
    // import — see LONDON365_ONLY_COUNTRIES). Per instructions, this
    // module must never force an import or touch the country/league
    // whitelist, so it just skips, logging once per EID to avoid spam.
    // Silenced on purpose: this is a GLOBAL feed and most EIDs will never
    // match anything we imported (different country/league — see
    // LONDON365_ONLY_COUNTRIES). That's expected, permanent, per-EID noise,
    // not a bug worth a log line every time it's first seen — it was
    // filling the logs with nothing actionable in it. The unknownEidWarned
    // tracking itself is untouched (still skips the DB round-trip on every
    // later tick for the same EID); only the console.log is gone.
    unknownEidWarned.add(eid);
    lastSeen.set(eid, { t: Number.isFinite(t) ? t : 0, yc1: 0, yc2: 0, rc1: 0, rc2: 0 });
    return;
  }

  const score = parseScore(attrs.SC);
  let minuteDisplay = normalizeLiveMinute(row.live_minute) || null; // verified source, see header comment
  // Most matches carry NO minute on the REST side (they only showed "LIVE").
  // T is the game clock in seconds (verified), so use it when REST has none,
  // and keep using it for matches already marked as derived (a value we
  // stored ourselves would otherwise freeze as the "REST minute").
  const derivedState = derivedClock.get(matchId);
  // The provider's own clock (T, ~1/sec) drives the minute we show whenever it agrees with the
  // minute we hold: the REST/odds minute can be ~30 s old, and broadcasting it stamped "now" made
  // the on-screen clock lag, stall and jump back. See pickProviderClock for the agreement rule.
  const restMinute = minuteDisplay;
  const providerClock = (!restMinute || (derivedState && !derivedState.restBacked))
    ? clockFromSeconds(t)
    : pickProviderClock(restMinute, t);
  if (providerClock) {
    minuteDisplay = providerClock;
    const nowW = Date.now();
    if (!derivedState || nowW - derivedState.at >= DERIVED_CLOCK_WRITE_MS) {
      derivedClock.set(matchId, { at: nowW, restBacked: Boolean(restMinute) && !(derivedState && !derivedState.restBacked) });
      // Batched (see clockWrites.js): not one awaited UPDATE per match in this hot path.
      queueClockWrite(matchId, minuteDisplay, nowW);
    }
  }
  // Event minute as the provider labels it: T is the game clock in seconds
  // (verified against its on-screen clock) and the minute in progress is
  // floor(T/60)+1. Falls back to the stored clock string without a usable T.
  const eventMinuteNow = Number.isFinite(t) && t >= 0 ? Math.floor(t / 60) + 1 : eventMinuteFromClock(minuteDisplay);
  // Per-tick log line (~1/sec per live match) is opt-in: it was flooding the
  // log stream and costs CPU for no diagnostic value once the feed is confirmed.
  if (TICK_LOG) console.log(`[live] EID=${eid} score=${attrs.SC || '?'} minute=${minuteDisplay || '?'}`);

  // BUG FIX: this fast (~1/sec) socket used to only ever write the score
  // into `live_statistics` (via recordGoalIfChanged below) and never into
  // matches_cache.live_home_score/live_away_score — the columns actually
  // read by GET /api/matches and GET /api/matches/:id (see routes/matches.js
  // and oddsUtils.mapEventToMatch). Those columns were only ever refreshed
  // by the *separate* 30s REST live loop (syncLondon365Live in london365.js).
  // Net effect: a client that (re)loads the match list, or reconnects after
  // missing the one-off pushGoal broadcast, could sit on a stale score for
  // up to ~30s even though this socket had the correct value the instant it
  // arrived — exactly the "provider is live but the page doesn't reflect it"
  // symptom. Now the confirmed score is written here immediately, so
  // matches_cache is never behind what this socket already knows.
  let homeScoreForBroadcast = row.live_home_score;
  let awayScoreForBroadcast = row.live_away_score;

  // Broadcast on EVERY processed update (not only when the score changes),
  // so a connected client's minute/score get resynced at this feed's real
  // ~1/sec cadence instead of waiting on the next goal or the slow 60s
  // match-list poll. Only ever carries values already verified elsewhere
  // (matches_cache.live_minute / live_home_score / live_away_score) — never
  // derived from the unconfirmed T/H1-H8/A1-A8 fields (see header comment).
  // Broadcast only when a connected client would actually see something
  // different (score/minute changed), or every LIVE_TICK_RESYNC_MS as a
  // safety net — not on every ~1/sec provider tick regardless of content.
  // Values are still only ever the already-verified matches_cache ones
  // (see header comment) — this only changes WHEN we send, never WHAT.
  // What the pitch shows: the provider's own VC code when we can decode it;
  // otherwise the latest increase of a per-team counter, held for a few
  // seconds. Counters confirmed against hand-labelled captures: C1/C2 corners,
  // H4/A4 dangerous attacks, H3/A3 attacks, H2/A2 offsides (each rose in the
  // same message as the matching action). Needs a baseline: the first message
  // of a match never produces an action.
  const num = (k) => Number(attrs[k]) || 0;
  const ctr = { c1: num('C1'), c2: num('C2'), h2: num('H2'), h3: num('H3'), h4: num('H4'), a2: num('A2'), a3: num('A3'), a4: num('A4') };
  const nowMs = Date.now();
  let recent = cardBaseline && cardBaseline.recent && cardBaseline.recent.until > nowMs ? cardBaseline.recent : null;
  let foundNow = null; // an action read from a counter that moved in THIS message
  if (cardBaseline && cardBaseline.ctr) {
    const up = (k) => ctr[k] > cardBaseline.ctr[k];
    const found = up('c1') ? ['home', 'corner'] : up('c2') ? ['away', 'corner']
      : up('h4') ? ['home', 'dangerous_attack'] : up('a4') ? ['away', 'dangerous_attack']
      : up('h3') ? ['home', 'attack'] : up('a3') ? ['away', 'attack']
      : up('h2') ? ['home', 'offside'] : up('a2') ? ['away', 'offside'] : null;
    if (found) { foundNow = makeAction(found[0], found[1]); recent = { ...foundNow, until: nowMs + 7000 }; }
  }
  const decodedAction = decodeLiveAction(attrs.VC);
  // Betting pause while a penalty is taken: set on the penalty code, lifted only by a goal, throw-in, corner, dangerous attack, goal kick or a whistle (see penaltyLock.js).
  if (decodedAction && (decodedAction.kind === 'penalty' || decodedAction.kind === 'review')) setPenaltyLock(matchId, nowMs);
  else if ((decodedAction && releasesPenaltyLock(decodedAction.kind)) || (score && (score.home !== row.live_home_score || score.away !== row.live_away_score))) clearPenaltyLock(matchId);
  recordVcSample(attrs.VC, decodedAction && decodedAction.label, { match: `${attrs.H} - ${attrs.A}`, score: attrs.SC, t: attrs.T });
  recordVcChange(matchId, attrs.VC, { match: `${attrs.H} - ${attrs.A}`, label: decodedAction && decodedAction.label, score: attrs.SC, t: attrs.T });
  observeVcFrame(eid, attrs, Boolean(decodedAction), { match: `${attrs.H} - ${attrs.A}` });
  const vcText = String(attrs.VC ?? '').trim();
  if (vcText && !decodedAction && !unmappedVcSeen.has(vcText) && unmappedVcSeen.size < UNMAPPED_VC_CAP) {
    unmappedVcSeen.add(vcText);
    console.log('[gamedetails] unmapped VC code "' + vcText + '" (EID ' + eid + ', T=' + attrs.T + ', SC=' + (attrs.SC || '?') + ') -- label it in server/liveAction.js');
  }
  // Last real action, kept (up to ACTION_HOLD_MS) until a NEWER action arrives, so a quiet / unknown next
  // message does not wipe the pitch. A newer action always replaces it (decoded VC first, then a moved counter);
  // the final whistle (VC 1017) clears it, the match is over.
  let held = cardBaseline && cardBaseline.held && cardBaseline.held.until > nowMs ? cardBaseline.held : null;
  // Stoppages (corner, free kick / foul, injury, substitution, goal) stay on the pitch for a minimum time even when the
  // very next frames already carry an attack or possession code -- the provider's own pitch keeps them up, ours used to
  // flash them for a frame. Only another stoppage replaces one inside that window.
  const incoming = decodedAction && decodedAction.kind !== 'half_time' && decodedAction.kind !== 'full_time' ? decodedAction
    : (foundNow ? { side: foundNow.side, kind: foundNow.kind, label: foundNow.label } : null);
  // The newest action ALWAYS replaces the one on the pitch (attack, dangerous attack, possession, corner... none is more important than
  // another) and it stays until the next one arrives; nothing suppresses a newer action.
  const suppressed = false;
  // Penalty shootout after the final whistle (codes in server/shootout.js): kept kick by kick, its legs settle when it ends.
  if (fullTimeWasSeen(matchId) && applyShootoutCode(matchId, vcText)) {
    saveShootout(matchId).then(() => (vcText === '1021' ? finishAfterShootout(matchId, row, score) : null)).catch((err) => console.error('[shootout]', err.message));
  }
  if (decodedAction && decodedAction.kind === 'full_time') {
    noteFullTime(matchId, attrs.T);
    held = null;
  } else if (incoming && !suppressed) {
    held = { action: incoming, until: nowMs + ACTION_HOLD_MS, stickyUntil: 0 };
  }
  const liveAction = suppressed
    ? held.action
    : (decodedAction
      || (foundNow ? { side: foundNow.side, kind: foundNow.kind, label: foundNow.label } : null)
      || (held ? held.action : null));
  const actionKey = (a) => (a ? a.side + ':' + a.kind : null);
  // Half time. VC=1015 is the provider's own "pushim" (hand-labelled capture);
  // it is held for HT_HOLD_MS so one quiet tick cannot flip the clients back to a
  // running clock before the REST sync (api_status) confirms it. Otherwise the
  // provider's status code from the REST sync is passed on, so clients learn about
  // HT / 2H at socket speed instead of at the next list refresh.
  const scoreMovedNow = Boolean(score) && (score.home !== row.live_home_score || score.away !== row.live_away_score);
  const releasedHt = maybeReleaseHalfTime(matchId, {
    action: decodedAction, restStatus: row.live_status, scoreMoved: scoreMovedNow, now: nowMs,
  });
  let statusOverride = null;
  if (releasedHt) {
    // The break is over: the ball is in play again -> second half (the REST sync later overwrites).
    statusOverride = '2H';
  } else if (liveAction && liveAction.kind === 'half_time' && enterHalfTime(matchId, nowMs)) {
    statusOverride = 'HT';
  }
  if (statusOverride) {
    // Persist so a list refresh / reconnect sees the same status as the live tick.
    row = { ...row, live_status: statusOverride };
    setLiveRow(matchId, row);
    pool.query('UPDATE matches_cache SET live_status = $1 WHERE id = $2', [statusOverride, matchId]).catch(() => {});
  }
  const liveStatusNow = isHalfTimeLatched(matchId, nowMs) ? 'HT' : (row.live_status || undefined);
  if (liveStatusNow === 'HT') {
    // Score is frozen at the whistle: remember it for first/second-half settlement.
    const htH = score && Number.isFinite(score.home) ? score.home : row.live_home_score;
    const htA = score && Number.isFinite(score.away) ? score.away : row.live_away_score;
    captureHalfTimeScore(matchId, htH, htA);
  }
  function broadcastTick() {
    const nowTs = Date.now();
    const prevBroadcast = lastBroadcast.get(matchId);
    const tickPayload = {
      minute: minuteDisplay || undefined,
      // Real server-side "as of now" reference for this push, same reason
      // as goalAnnouncer.js -- without it the frontend clock briefly
      // anchors a fresh minute to a stale timestamp already in state.
      minuteUpdatedAt: minuteDisplay ? nowTs : undefined,
      homeScore: homeScoreForBroadcast ?? undefined,
      awayScore: awayScoreForBroadcast ?? undefined,
      // What the provider's pitch shows right now (attack, corner, ...),
      // decoded from VC only for codes confirmed in liveAction.js; null when
      // the code is unknown so the client clears any previous label.
      action: liveAction,
      // HT / 1H / 2H ... so the client can stop and restart its clock at once.
      liveStatus: liveStatusNow,
    };
    const changed = !prevBroadcast
      || actionKey(prevBroadcast.action) !== actionKey(liveAction)
      || prevBroadcast.liveStatus !== tickPayload.liveStatus
      || minuteBucket(prevBroadcast.minute) !== minuteBucket(tickPayload.minute)
      || prevBroadcast.homeScore !== tickPayload.homeScore
      || prevBroadcast.awayScore !== tickPayload.awayScore;
    const dueForResync = !prevBroadcast || (nowTs - prevBroadcast.ts) >= LIVE_TICK_RESYNC_MS;
    if (changed || dueForResync) {
      pushLiveTick(matchId, tickPayload);
      lastBroadcast.set(matchId, { ...tickPayload, ts: nowTs });
    }
  }

  const scoreChanged = Boolean(score)
    && (score.home !== row.live_home_score || score.away !== row.live_away_score);
  const prevScoreRow = { live_home_score: row.live_home_score, live_away_score: row.live_away_score };
  const goalEv = { id: matchId, home_team: attrs.H || row.home_team, away_team: attrs.A || row.away_team };

  if (scoreChanged) {
    // INSTANT PATH: the goal and the new score go to every connected client
    // straight from memory, before any Postgres round trip. Persistence (the
    // UPDATE below, match_events, live_statistics) follows and used to sit in
    // FRONT of the push -- 3 sequential DB round trips (plus a possible Neon
    // cold start) between the provider's tick and the client's screen.
    homeScoreForBroadcast = score.home;
    awayScoreForBroadcast = score.away;
    announceGoalIfChanged(goalEv, score, minuteDisplay, prevScoreRow);
    broadcastTick();
    await pool.query(
      'UPDATE matches_cache SET live_home_score = $1, live_away_score = $2 WHERE id = $3',
      [score.home, score.away, matchId]
    );
    // Keep the in-memory copy in step with the row we just wrote. `row` itself
    // is left untouched: everything below (goal diff, `before`) needs the
    // PRE-update values.
    setLiveRow(matchId, { ...row, live_home_score: score.home, live_away_score: score.away });
  }

  if (score) {
    const ev = goalEv;
    const before = `${row.live_home_score}-${row.live_away_score}`;
    await recordGoalIfChanged(ev, score, minuteDisplay, prevScoreRow, eventMinuteNow);
    if (`${score.home}-${score.away}` !== before) {
      const team = Math.sign(score.home - (row.live_home_score || 0)) === 1 ? 'home' : 'away';
      console.log(`[live-event] GOAL EID=${eid} team=${team} score=${score.home}-${score.away} minute=${minuteDisplay || '?'}`);
      // The codes sent in the 5 minutes before this goal, kept in the database (one small row per goal).
      try {
        Promise.resolve(pool.query(
          'INSERT INTO goal_vc_log (match_id, match_name, minute, score, codes, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
          [matchId, `${attrs.H} - ${attrs.A}`, minuteDisplay || null, `${score.home}-${score.away}`, JSON.stringify(getRecentVc(matchId)), Date.now()]
        )).catch(() => {});
      } catch { /* logging only: never affects the goal */ }
    }
  }

  // Steady ~1/sec resync path (a score change was already broadcast above).
  broadcastTick();

  // Diagnostic: fields whose meaning is not confirmed (PG, AM, TA, S, Pj, XY) are empty in every capture so far.
  // Log each distinct non-empty value once, so a penalty (or any other) flag in the feed can be identified.
  for (const k of ['PG', 'AM', 'TA', 'S', 'Pj', 'XY']) {
    const v = attrs[k];
    if (v == null || v === '') continue;
    const key = `${k}=${v}`;
    if (seenUnknownFlags.has(key) || seenUnknownFlags.size > 200) continue;
    seenUnknownFlags.add(key);
    console.log(`[live-flag] EID=${eid} ${key} SC=${attrs.SC} T=${attrs.T}`);
  }
  const yc1 = Number(attrs.YC1) || 0, yc2 = Number(attrs.YC2) || 0;
  const rc1 = Number(attrs.RC1) || 0, rc2 = Number(attrs.RC2) || 0;
  // C1/C2 = corners. Naming follows the exact same <letter><side> pattern
  // as YC1/YC2 (yellow cards) and RC1/RC2 (red cards) above, which is a
  // real, verified field -- high confidence this is the same convention,
  // not a guess. H1-H8/A1-A8 are NOT parsed here: their meaning isn't
  // confirmed (except H7/A7, see below), and mislabeling a live stat wrong
  // is worse than just not showing it.
  const c1 = Number(attrs.C1) || 0, c2 = Number(attrs.C2) || 0;
  // H7/A7 = possession %. Confirmed structurally (not guessed): in every
  // captured sample H7+A7 sums to exactly 100, which uniquely identifies a
  // possession-percentage pair among this feed's fields.
  const hasPossession = attrs.H7 !== undefined && attrs.H7 !== '' && attrs.A7 !== undefined && attrs.A7 !== '';
  const posHome = hasPossession ? Number(attrs.H7) : null;
  const posAway = hasPossession ? Number(attrs.A7) : null;
  const prevCards = cardBaseline || { yc1: 0, yc2: 0, rc1: 0, rc2: 0, c1: 0, c2: 0, posHome: null, posAway: null };
  const now = Date.now();
  const minuteNum = eventMinuteNow;

  // Totals on a first-ever message are history we cannot date, EXCEPT very
  // early in a match (a fresh session / reused EID), where the true starting
  // counts are zero and a first card or corner really is new.
  const baselineKnown = Boolean(cardBaseline) || (Number.isFinite(t) && t <= 300);
  async function recordCard(type, team, count) {
    // Clients first (memory), history row after -- same reasoning as goals.
    pushCardEvent(matchId, { cardType: type, team, count, minute: minuteDisplay || undefined, minuteUpdatedAt: minuteDisplay ? now : undefined });
    if (!(await insertEventOnce(matchId, minuteNum, type, team, String(count), now))) return;
    console.log(`[live-event] ${type} EID=${eid} team=${team} minute=${minuteDisplay || '?'}`);
  }
  // Only against a known baseline: on the first message we ever see for a
  // match (or after the baseline was dropped) the totals are history we cannot
  // date, and turning them into events stamped with the CURRENT minute is what
  // produced cards at the wrong minute. The totals themselves are still saved
  // to live_statistics below.
  // After a restart / deploy the in-memory baseline is gone, yet live_statistics still holds the totals seen BEFORE this message:
  // those are the real baseline (read once, used for cards and corners), so what happened in the gap is logged, not lost.
  let savedStats = null;
  if (!cardBaseline && !baselineKnown) {
    try { savedStats = (await pool.query('SELECT corners_home, corners_away, yellow_home, yellow_away, red_home, red_away FROM live_statistics WHERE match_id = $1', [matchId])).rows[0] || null; }
    catch { savedStats = null; }
  }
  const nz = (v) => (v == null ? null : (Number(v) || 0));
  let cardPrev = prevCards;
  let cardKnown = baselineKnown;
  if (savedStats && [savedStats.yellow_home, savedStats.yellow_away, savedStats.red_home, savedStats.red_away].every((v) => v != null)) {
    cardPrev = { ...prevCards, yc1: nz(savedStats.yellow_home), yc2: nz(savedStats.yellow_away), rc1: nz(savedStats.red_home), rc2: nz(savedStats.red_away) };
    cardKnown = true;
  }
  if (cardKnown) {
    if (yc1 > cardPrev.yc1) await recordCard('YELLOW_CARD', 'home', yc1);
    if (yc2 > cardPrev.yc2) await recordCard('YELLOW_CARD', 'away', yc2);
    if (rc1 > cardPrev.rc1) await recordCard('RED_CARD', 'home', rc1);
    if (rc2 > cardPrev.rc2) await recordCard('RED_CARD', 'away', rc2);
  }

  // Corners as discrete events (the "Ngjarjet" list), one per increment of
  // C1/C2. Only once a baseline exists: on the first message we ever see for a
  // match the totals are history we cannot date, so they must not be turned
  // into events at the current minute. Capped per tick so a data glitch can't
  // flood the table.
  // After a restart/deploy the in-memory baseline is gone, yet live_statistics still holds the totals we saw BEFORE this message: those are
  // the real baseline, so corners won in the gap are logged instead of being treated as undatable history (this is why a match showed 1 corner).
  let cornerPrev = prevCards;
  let cornerKnown = baselineKnown;
  if (savedStats && savedStats.corners_home != null && savedStats.corners_away != null) {
    cornerPrev = { ...prevCards, c1: nz(savedStats.corners_home), c2: nz(savedStats.corners_away) };
    cornerKnown = true;
  }
  if (cornerKnown) {
    const addCorners = async (team, from, to) => {
      for (let n = from + 1; n <= Math.min(to, from + 6); n++) {
        await insertEventOnce(matchId, minuteNum, 'CORNER', team, String(n), now);
      }
    };
    if (c1 > cornerPrev.c1) await addCorners('home', cornerPrev.c1, c1);
    if (c2 > cornerPrev.c2) await addCorners('away', cornerPrev.c2, c2);
  }
  if (baselineKnown && attrs.C1 !== undefined && attrs.C1 !== '' && attrs.C2 !== undefined && attrs.C2 !== '') await retractCorners(matchId, c1, c2, now);
  if (baselineKnown) {
    const has = (k) => attrs[k] !== undefined && attrs[k] !== '';
    const counts = {};
    if (has('YC1') && has('YC2')) counts.YELLOW_CARD = { home: yc1, away: yc2 };
    if (has('RC1') && has('RC2')) counts.RED_CARD = { home: rc1, away: rc2 };
    if (counts.YELLOW_CARD || counts.RED_CARD) await retractCards(matchId, counts, now);
  }

  // Penalty kicks as discrete events (VC x1236, "Goditje dënimi"). Logged on the message where the
  // code first appears (and again only after it went away and PENALTY_REPEAT_GUARD_MS passed), with
  // the team's running penalty count as detail. Needs a known baseline for the same reason as corners.
  {
    const isPenalty = Boolean(decodedAction) && decodedAction.kind === 'penalty' && Boolean(decodedAction.side);
    const st = penaltyState.get(matchId) || { active: false, at: 0 };
    if (baselineKnown && isPenalty && !st.active && now - st.at > PENALTY_REPEAT_GUARD_MS) {
      const team = decodedAction.side;
      try {
        const { rows } = await pool.query(
          `SELECT COUNT(*)::int AS n FROM match_events WHERE match_id = $1 AND type = 'PENALTY' AND team = $2`,
          [matchId, team]
        );
        const n = (rows && rows[0] ? Number(rows[0].n) : 0) + 1;
        if (await insertEventOnce(matchId, minuteNum, 'PENALTY', team, String(n), now)) {
          console.log(`[live-event] PENALTY EID=${eid} team=${team} minute=${minuteDisplay || '?'}`);
        }
        st.at = now;
      } catch (err) {
        console.error('[london365-gamedetails] penalty event failed:', err.message);
      }
    }
    st.active = isPenalty;
    if (penaltyState.size >= PENALTY_STATE_CAP) penaltyState.clear();
    penaltyState.set(matchId, st);
  }

  // Keep the aggregate totals the stats panel actually reads
  // (live_statistics.cards_home/away) in step with the discrete
  // match_events rows above -- these were previously only ever recorded as
  // individual events, never summed into the columns the UI queries, so
  // the "Cards" stat box stayed empty even though card data WAS arriving.
  // Only written when it actually changed, same reasoning as
  // live_minute_updated_at: an unconditional write on every ~1/sec tick
  // would be a lot of unnecessary churn for a number that rarely moves.
  // Also written on the first message of a match (no baseline) so a match with no cards at all
  // still gets explicit zeros for the yellow / red columns (a missing value never counts as 0).
  const hasCardFields = ['YC1', 'YC2', 'RC1', 'RC2'].every((k) => attrs[k] !== undefined && attrs[k] !== '');
  if ((!cardBaseline && hasCardFields) || yc1 !== prevCards.yc1 || yc2 !== prevCards.yc2 || rc1 !== prevCards.rc1 || rc2 !== prevCards.rc2) {
    try {
      await pool.query(
        `INSERT INTO live_statistics (match_id, cards_home, cards_away, yellow_home, yellow_away, red_home, red_away, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (match_id) DO UPDATE SET cards_home = excluded.cards_home, cards_away = excluded.cards_away,
           yellow_home = excluded.yellow_home, yellow_away = excluded.yellow_away,
           red_home = excluded.red_home, red_away = excluded.red_away, updated_at = excluded.updated_at`,
        [matchId, yc1 + rc1, yc2 + rc2, yc1, yc2, rc1, rc2, now]
      );
    } catch {
      await pool.query(
        `INSERT INTO live_statistics (match_id, cards_home, cards_away, updated_at)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (match_id) DO UPDATE SET cards_home = excluded.cards_home, cards_away = excluded.cards_away, updated_at = excluded.updated_at`,
        [matchId, yc1 + rc1, yc2 + rc2, now]
      );
    }
  }
  // Corners -- same reasoning/shape as cards above, only written on change. Also written on the first
  // message of a match so "0-0 corners" is an explicit 0 (a missing value is hidden by the UI, so the
  // Korne row used to be absent until the first corner of the match).
  const hasCornerFields = attrs.C1 !== undefined && attrs.C1 !== '' && attrs.C2 !== undefined && attrs.C2 !== '';
  if ((!cardBaseline && hasCornerFields) || c1 !== prevCards.c1 || c2 !== prevCards.c2) {
    await pool.query(
      `INSERT INTO live_statistics (match_id, corners_home, corners_away, updated_at)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (match_id) DO UPDATE SET corners_home = excluded.corners_home, corners_away = excluded.corners_away, updated_at = excluded.updated_at`,
      [matchId, c1, c2, now]
    );
  }
  // Attacks / dangerous attacks (provider counters H3/A3 and H4/A4) for the ring stats. Only on change, and on the
  // first message of a match; a database without the columns just skips it (the rest of the row is unaffected).
  const hasAttackFields = ['H3', 'A3', 'H4', 'A4'].some((k) => attrs[k] !== undefined && attrs[k] !== '');
  const prevCtr = cardBaseline && cardBaseline.ctr;
  if (hasAttackFields && (!prevCtr || ctr.h3 !== prevCtr.h3 || ctr.a3 !== prevCtr.a3 || ctr.h4 !== prevCtr.h4 || ctr.a4 !== prevCtr.a4)) {
    try {
      await pool.query(
        `INSERT INTO live_statistics (match_id, attacks_home, attacks_away, dangerous_attacks_home, dangerous_attacks_away, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (match_id) DO UPDATE SET attacks_home = excluded.attacks_home, attacks_away = excluded.attacks_away,
           dangerous_attacks_home = excluded.dangerous_attacks_home, dangerous_attacks_away = excluded.dangerous_attacks_away, updated_at = excluded.updated_at`,
        [matchId, ctr.h3, ctr.a3, ctr.h4, ctr.a4, now]
      );
    } catch { /* columns not migrated yet */ }
  }
  // Possession -- only written when the feed actually sent a value for
  // this tick (hasPossession), and only on change, same as the others.
  if (hasPossession && (posHome !== prevCards.posHome || posAway !== prevCards.posAway)) {
    await pool.query(
      `INSERT INTO live_statistics (match_id, possession_home, possession_away, updated_at)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (match_id) DO UPDATE SET possession_home = excluded.possession_home, possession_away = excluded.possession_away, updated_at = excluded.updated_at`,
      [matchId, posHome, posAway, now]
    );
  }

  // Heartbeat: the counters above are only written when they CHANGE (a corner every few minutes), so
  // live_statistics.updated_at stopped moving and after STATS_STALE_MS (60 s) the detail endpoint
  // treated the whole row as stale and dropped corners / cards / possession -- the stats vanished
  // between events. A throttled touch tells the endpoint the feed is still delivering.
  let hb = cardBaseline && cardBaseline.hb ? cardBaseline.hb : 0;
  if (now - hb >= STATS_HEARTBEAT_MS) {
    try {
      await pool.query('UPDATE live_statistics SET updated_at = $2 WHERE match_id = $1', [matchId, now]);
      hb = now;
    } catch { /* best effort: the next tick retries */ }
  }

  lastSeen.set(eid, { t: Number.isFinite(t) ? t : (prevSeen ? prevSeen.t : 0), yc1, yc2, rc1, rc2, c1, c2, posHome, posAway, ctr, recent, held, hb, sig: actionSignature(attrs) });
}

export function getGameDetailsMemoryDiagnostics() {
  return {
    pruneRuns,
    lastSeen: lastSeen.size,
    lastTouched: lastTouched.size,
    unknownEidWarned: unknownEidWarned.size,
    lastBroadcast: lastBroadcast.size,
  };
}

// The shootout is over: settle its legs, then close the match for good (its 90 minutes were settled at the final whistle).
async function finishAfterShootout(matchId, row, score) {
  await settleShootoutLegs(matchId, recomputeBetStatus);
  const home = score && Number.isFinite(score.home) ? score.home : Number(row.live_home_score);
  const away = score && Number.isFinite(score.away) ? score.away : Number(row.live_away_score);
  if (Number.isFinite(home) && Number.isFinite(away)) await settleMatch(matchId, home, away);
}
