// Flashscore: SCORERS' and CARDED players' NAMES, plus which red card was a second yellow. The bundled scraper is started by the app itself (flashscoreProc.js); FLASHSCORE=0 turns it off.
// It only fills in the player name of GOAL / YELLOW_CARD / RED_CARD rows our provider already logged (and marks a red as "(2nd yellow)"): never scores, minutes, halves, clocks, statuses, odds, corners, and it never adds a card or settles anything.
// Matches are linked to their Flashscore fixture by team names + kick-off; a match whose incidents do not add up to Flashscore's score is skipped.
// Optional: FLASHSCORE_URL (external service)   FLASHSCORE_INTERVAL_MS (default 90000, min 30000)   FLASHSCORE_BACKFILL_HOURS (default 30)
import { pool } from './db.js';
import { serviceBase, enabled } from './flashscoreProc.js';
import { parseMatchList, incidentRows, incidentDiag, findFlashscoreMatch, finalStats, fsPhaseOf, liveStatsFrom } from './flashscoreMap.js';
import { noteFsPhase, fsLinkOf, rememberFsLink, forgetFsPhase } from './fsPhase.js';
import { getWatchedMatchIds } from './ws.js';

const timeout = () => Math.max(5000, Number(process.env.FLASHSCORE_TIMEOUT_MS) || 20000);
async function get(path, fetchImpl, base) {
  const res = await fetchImpl(base + path, { signal: AbortSignal.timeout(timeout()) });
  if (!res.ok) throw new Error('flashscore HTTP ' + res.status);
  return res.json();
}

// ONLY the scorer's NAME: a goal row our provider already logged (same team + running score) gets the player's name when it has none.
// Minutes, halves, scores, missing goals, corners, cards... all stay exactly as the provider wrote them; nothing is ever added or moved.
async function logGoals(row, goals) {
  let named = 0;
  const { rows: mine } = await pool.query(
    'SELECT id, team, player, detail FROM match_events WHERE match_id = $1 AND type = $2 ORDER BY created_at, id', [row.id, 'GOAL']);
  for (const side of [row.home_team, row.away_team]) {
    const fsGoals = goals.filter((g) => g.team === side);
    const ours = (mine || []).filter((e) => e.team === side);
    fsGoals.forEach((g, i) => {
      if (!g.player) return;
      // same running score first; otherwise the n-th goal of that team, only when both sides count the same number of goals for it
      const hit = ours.find((e) => e.detail === g.detail) || (ours.length === fsGoals.length ? ours[i] : null);
      if (hit && !hit.player) { hit.player = g.player; hit.__set = true; }
    });
  }
  for (const e of mine || []) {
    if (e.__set) { await pool.query('UPDATE match_events SET player = $2 WHERE id = $1 AND player IS NULL', [e.id, e.player]); named++; }
  }
  return named;
}

// Cards: the provider's card rows get the carded player's NAME, and a red card that Flashscore shows as a second yellow ("Yellow/Red") is marked
// "(2nd yellow)" in the player field (like "(a.g.)" on own goals), because the provider logs it as a plain red and the card markets count it as 2
// (cardCount.js). Linked by side + type + minute (+-1), NOT by order: a card the provider missed (Inter - Torino 13.12) must not shift the others.
// Nothing is ever added or moved; an already written name is kept, only the mark is added.
export const SECOND_YELLOW_MARK = ' (2nd yellow)';
const nameKey = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\(.*?\)/g, ' ').split(/[^a-z0-9]+/).filter((t) => t.length >= 3).sort((a, b) => b.length - a.length)[0] || '';
// A player is shown a plain yellow ONCE: his second yellow arrives as a red. A name that would put a second plain yellow on the same side on
// the same player (Sunderland - Crystal Palace 20.12: "Dario Osorio" written over another card of a side that already had "Osorio D.") is a
// wrong link between the two feeds, so the name is not written (the card keeps its provider data, with no name).
export function repeatsYellowName(rows, row, name) {
  if (row.type !== 'YELLOW_CARD') return false;
  const key = nameKey(name);
  return Boolean(key) && rows.some((o) => o !== row && o.type === 'YELLOW_CARD' && o.team === row.team && nameKey(o.player) === key);
}
async function logCards(row, fsCards) {
  const { rows: mine } = await pool.query(
    "SELECT id, team, type, player, minute FROM match_events WHERE match_id = $1 AND type IN ('YELLOW_CARD','RED_CARD') ORDER BY created_at, id", [row.id]);
  if (!mine || !mine.length) return 0;
  const sideOf = (team) => (team === row.home_team ? 'home' : team === row.away_team ? 'away' : team);
  // a Flashscore red is a second yellow when the same player (surname) already has a yellow of that side, the "Yellow/Red" row's own yellow included
  const cards = fsCards.map((c) => ({ ...c, side: sideOf(c.team) }));
  for (const c of cards) {
    c.second = c.type === 'RED_CARD' && cards.some((y) => y.type === 'YELLOW_CARD' && y.side === c.side && nameKey(y.player) && nameKey(y.player) === nameKey(c.player) && Number(y.minute) <= Number(c.minute));
  }
  const used = new Set();
  let changed = 0;
  for (const e of mine) {
    if (!Number.isFinite(Number(e.minute))) continue;
    let best = null;
    for (const c of cards) {
      if (used.has(c) || c.type !== e.type || c.side !== e.team) continue;
      const d = Math.abs(Number(c.minute) - Number(e.minute));
      if (d <= 1 && (!best || d < best.d)) best = { c, d };
    }
    if (!best) continue;
    used.add(best.c);
    let name = e.player || best.c.player || null;
    if (best.c.second && name && !/\(2nd yellow\)/i.test(name)) name += SECOND_YELLOW_MARK;
    else if (best.c.second && !name) name = SECOND_YELLOW_MARK.trim();
    if (name && name !== e.player && !e.player && repeatsYellowName(mine, e, name)) continue;
    if (name && name !== e.player) {
      await pool.query('UPDATE match_events SET player = $2 WHERE id = $1', [e.id, name]);
      changed++;
    }
  }
  return changed;
}


// The fixture of one of our matches. The first link is made by names + kick-off (findFlashscoreMatch); from then on the match keeps the
// Flashscore fixture ID, so every later cycle reads the same fixture. A fixture that vanished from the list is looked up again by names.
function linkFixture(list, row) {
  const id = fsLinkOf(row.id);
  if (id) { const hit = list.find((x) => x.id === id); if (hit) return hit; }
  const f = findFlashscoreMatch(list, row);
  if (f) rememberFsLink(row.id, f.id);
  return f;
}
function observePhase(row, f, now) {
  const phase = fsPhaseOf(f);
  if (!phase) return;
  noteFsPhase(row.id, { fsId: f.id, phase, home: f.homeScore, away: f.awayScore, stageId: f.stageId, start: f.start }, now);
}
// Shots / shots on target / possession / xG for the match page, only for matches somebody is looking at. Only EMPTY columns are filled:
// a value the provider sent is never replaced.
const liveStatsAt = new Map();
async function saveLiveStats(row, f, fetchImpl, base, now) {
  if (now - (liveStatsAt.get(row.id) || 0) < 60000) return;
  liveStatsAt.set(row.id, now);
  if (liveStatsAt.size > 2000) liveStatsAt.clear();
  const st = liveStatsFrom(await get(`/matches/statistics?match=${encodeURIComponent(f.id)}`, fetchImpl, base));
  if (!st) return;
  const v = (k, i) => (st[k] ? st[k][i] : null);
  const rnd = (x) => (x == null ? null : Math.round(x));
  await pool.query(
    `INSERT INTO live_statistics (match_id, shots_home, shots_away, shots_on_target_home, shots_on_target_away, possession_home, possession_away, xg_home, xg_away, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (match_id) DO UPDATE SET
       shots_home = COALESCE(live_statistics.shots_home, excluded.shots_home), shots_away = COALESCE(live_statistics.shots_away, excluded.shots_away),
       shots_on_target_home = COALESCE(live_statistics.shots_on_target_home, excluded.shots_on_target_home), shots_on_target_away = COALESCE(live_statistics.shots_on_target_away, excluded.shots_on_target_away),
       possession_home = COALESCE(live_statistics.possession_home, excluded.possession_home), possession_away = COALESCE(live_statistics.possession_away, excluded.possession_away),
       xg_home = COALESCE(live_statistics.xg_home, excluded.xg_home), xg_away = COALESCE(live_statistics.xg_away, excluded.xg_away)`,
    [row.id, v('shots', 0), v('shots', 1), v('shotsOnTarget', 0), v('shotsOnTarget', 1), rnd(v('possession', 0)), rnd(v('possession', 1)), v('xg', 0), v('xg', 1), now]);
}

const doneFinished = new Set();
// Final corner / card totals (a third opinion for settlement, see statVote.js): fetched once the match is FINISHED, retried a few cycles when
// Flashscore has not published them yet, then given up. A failure here never touches the names / incidents above.
const statsDone = new Set();
const statsTries = new Map();
const MAX_STATS_TRIES = 12;
const needsStats = (r) => r.status === 'FINISHED' && !statsDone.has(r.id) && (statsTries.get(r.id) || 0) < MAX_STATS_TRIES;
async function saveFinalStats(row, f, fetchImpl, base, now) {
  statsTries.set(row.id, (statsTries.get(row.id) || 0) + 1);
  const st = finalStats(await get(`/matches/statistics?match=${encodeURIComponent(f.id)}`, fetchImpl, base));
  if (!st) return false;
  await pool.query(
    `INSERT INTO fs_match_stats (match_id, corners_home, corners_away, yellow_home, yellow_away, red_home, red_away, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (match_id) DO UPDATE SET corners_home = excluded.corners_home, corners_away = excluded.corners_away,
       yellow_home = excluded.yellow_home, yellow_away = excluded.yellow_away, red_home = excluded.red_home, red_away = excluded.red_away, updated_at = excluded.updated_at`,
    [row.id, st.cornersHome, st.cornersAway, st.yellowHome, st.yellowAway, st.redHome, st.redAway, now]);
  statsDone.add(row.id);
  return true;
}
const lastDiag = new Map();
let backfilled = false;

export async function runFlashscore({ now = Date.now(), fetchImpl = globalThis.fetch, sinceMs = 6 * 3600 * 1000 } = {}) {
  if (!fetchImpl || !enabled()) return { disabled: true };
  // Football matches that are live, or finished since `sinceMs` ago (the final scorers are captured once per process).
  const { rows } = await pool.query(
    `SELECT id, home_team, away_team, start_time, status, league FROM matches_cache
      WHERE status IN ('LIVE','FINISHED') AND start_time::timestamptz BETWEEN $1::timestamptz AND $2::timestamptz
      ORDER BY start_time`,
    [new Date(now - sinceMs).toISOString(), new Date(now + 5 * 60000).toISOString()]
  );
  const todo = rows.filter((r) => !doneFinished.has(r.id) || needsStats(r));
  if (!todo.length) return { candidates: 0 };
  const base = serviceBase({ now });
  if (!base) return { disabled: true };
  const list = [];
  const days = sinceMs > 20 * 3600 * 1000 ? [0, -1, -2] : [0, -1];
  for (const day of days) {
    try { list.push(...parseMatchList(await get(`/matches?sport=football&day=${day}`, fetchImpl, base))); } catch (e) { if (day === 0) throw e; }
  }
  const seen = new Set();
  for (let i = list.length - 1; i >= 0; i--) { if (seen.has(list[i].id)) list.splice(i, 1); else seen.add(list[i].id); }
  const out = { candidates: todo.length, matched: 0, named: 0 };
  let watched = new Set();
  try { watched = new Set([...getWatchedMatchIds()].map(String)); } catch { /* nobody is watching */ }
  const unmatched = [];
  for (const row of todo) { // one match after the other
    const f = linkFixture(list, row);
    if (!f) { if (unmatched.length < 8) unmatched.push(row.home_team + ' v ' + row.away_team); continue; }
    out.matched++;
    if (row.status === 'LIVE') {
      observePhase(row, f, now);
      if (watched.has(String(row.id)) || watched.has(String(row.id).replace(/^l365-/, ''))) { try { await saveLiveStats(row, f, fetchImpl, base, now); } catch (err) { console.error('[flashscore] live stats of ' + row.id + ' failed:', err.message); } }
    } else forgetFsPhase(row.id);
    if (needsStats(row)) { try { if (await saveFinalStats(row, f, fetchImpl, base, now)) out.stats = (out.stats || 0) + 1; } catch (err) { console.error('[flashscore] stats of ' + row.id + ' failed:', err.message); } }
    if (doneFinished.has(row.id)) continue;
    try {
      const summary = await get(`/matches/summary?match=${encodeURIComponent(f.id)}`, fetchImpl, base);
      const ev = incidentRows(summary, f, row.home_team, row.away_team);
      if (ev) {
        out.named += await logGoals(row, ev.filter((e) => e.type === 'GOAL'));
        out.cards = (out.cards || 0) + await logCards(row, ev.filter((e) => e.type === 'YELLOW_CARD' || e.type === 'RED_CARD'));
        if (row.status === 'FINISHED') doneFinished.add(row.id);
      } else {
        const msg = incidentDiag(summary, f);
        if (lastDiag.get(row.id) !== msg) { lastDiag.set(row.id, msg); console.warn('[flashscore] incidents of ' + row.id + ' do not add up (' + msg + ') -- goals not logged'); }
      }
    } catch (err) { console.error('[flashscore] match ' + row.id + ' failed:', err.message); }
  }
  if (unmatched.length) out.unmatched = unmatched;
  return out;
}

let lastErrAt = 0;
export function startFlashscoreLoop() {
  if (!enabled()) return;
  const every = Math.max(30000, Number(process.env.FLASHSCORE_INTERVAL_MS || 90000));
  const backfillMs = Math.max(6, Number(process.env.FLASHSCORE_BACKFILL_HOURS || 30)) * 3600 * 1000;
  let busy = false;
  const tick = () => {
    if (busy) return;
    busy = true;
    // the first pass after a start goes through every match of the last ~30 h (today's tickets included); later passes only the recent ones
    const sinceMs = backfilled ? 6 * 3600 * 1000 : backfillMs;
    runFlashscore({ sinceMs }).then((r) => {
      if (r && !r.disabled) backfilled = true;
      if (r && (r.named || r.stats || (r.unmatched && r.unmatched.length))) console.log('[flashscore] ' + JSON.stringify(r));
    }).catch((err) => { if (Date.now() - lastErrAt > 15 * 60000) { lastErrAt = Date.now(); console.error('[flashscore] cycle failed:', err.message); } })
      .finally(() => { busy = false; });
  };
  const t = setInterval(tick, every);
  if (t.unref) t.unref();
  setTimeout(tick, 20000);
  console.log('[flashscore] goals on, every ' + every + 'ms');
}

export const __resetForTests = () => { liveStatsAt.clear(); doneFinished.clear(); statsDone.clear(); statsTries.clear(); lastDiag.clear(); backfilled = false; };
