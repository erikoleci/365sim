// The provider's own event list of a live game (field "result_list" of the live list), e.g.
//   "2,1,1,327606921,1,13:00;2,1,2,327607979,1,18:00;4,1,1,327608431,1,20:00;..."
//   type , side (1 home / 2 away) , sequence , id , flag , minute:second
// Checked 2026-11-14 against the provider's own match page (Kosovo - Israel): type 2 = corner (13' 18' 25' 26' 40' 41'),
// type 4 = yellow card (20' home, 27' away). Only those two types are trusted; any other type is left alone (and logged once
// by the caller as evidence) because its meaning is not confirmed.
// Type 1 = GOAL, confirmed 2026-11-26 on four live games (Muranga Seal-KCB 0-2, Tai Po-Adelaide 0-3, Tesla PA U20-Venus PA U20 2-0,
// Persika-Persipa 3-0): the number of type-1 entries per side equalled the score each time. Goals are only used to FILL GAPS
// (see reconcileGoals): the socket stays the primary source, the list recovers what it missed (restart, first-seen 2+ goals). This list does not depend on the game-details socket,
// so a restart of the app or a match the socket never delivers still ends with the full timeline.
import pool from '../db.js';
import { halfSql } from '../eventHalf.js';
import { setProviderCorners } from '../providerCounters.js';
import { sameTeam } from '../fixtureDedupe.js';

const TYPES = { 2: 'CORNER', 4: 'YELLOW_CARD' };

export function parseResultList(text) {
  const out = [];
  for (const part of String(text || '').split(';')) {
    const f = part.split(',');
    if (f.length < 6) continue;
    const type = Number(f[0]);
    const side = Number(f[1]);
    const m = /^(\d{1,3}):(\d{2})$/.exec(String(f[5]).trim());
    if (!Number.isInteger(type) || (side !== 1 && side !== 2) || !m) continue;
    out.push({ type, side, seconds: Number(m[1]) * 60 + Number(m[2]) });
  }
  return out;
}

// Rows to log: type name, team, running count of that type for that team (the same "detail" the game-details path writes), minute.
export function providerEventRows(text) {
  const counts = {};
  const rows = [];
  const list = parseResultList(text).sort((a, b) => a.seconds - b.seconds);
  for (const e of list) {
    const type = TYPES[e.type];
    if (!type) continue;
    const team = e.side === 1 ? 'home' : 'away';
    const key = type + ':' + team;
    counts[key] = (counts[key] || 0) + 1;
    rows.push({ type, team, detail: String(counts[key]), minute: Math.floor(e.seconds / 60), seconds: e.seconds });
  }
  return rows;
}

// Goals of the list in time order, with the running score after each ("1-0", "1-1"...).
export function providerGoals(text) {
  let h = 0; let a = 0;
  return parseResultList(text).filter((e) => e.type === 1).sort((x, y) => x.seconds - y.seconds).map((e) => {
    if (e.side === 1) h++; else a++;
    return { side: e.side === 1 ? 'home' : 'away', minute: Math.floor(e.seconds / 60), seconds: e.seconds, score: h + '-' + a };
  });
}

// Which goals of the list are missing from the logged GOAL rows of one side: every logged row consumes the listed goal with the
// nearest minute (within 1'), the rest are missing; never more than the difference in counts.
export function missingGoals(listGoals, loggedMinutes) {
  const left = [...listGoals];
  for (const m of loggedMinutes) {
    let best = -1;
    for (let i = 0; i < left.length; i++) if (Math.abs(left[i].minute - Number(m)) <= 1 && (best < 0 || Math.abs(left[i].minute - Number(m)) < Math.abs(left[best].minute - Number(m)))) best = i;
    if (best >= 0) left.splice(best, 1);
  }
  return left.slice(0, Math.max(0, listGoals.length - loggedMinutes.length));
}

// Fills goals the socket never logged. Only when the list agrees with the live score for BOTH sides (a lagging or foreign list
// proves nothing), and only the missing ones. Minutes are the provider's own (exact).
async function reconcileGoals(matchId, text, score, goalRows, { db, now, nowSec }) {
  const list = providerGoals(text);
  if (!list.length || !score) return 0;
  const lh = list.filter((g) => g.side === 'home'); const la = list.filter((g) => g.side === 'away');
  if (lh.length !== score.home || la.length !== score.away) return 0;
  if (goalRows.length >= list.length) return 0;
  const { rows: mr } = await db.query('SELECT home_team, away_team FROM matches_cache WHERE id = $1', [matchId]);
  const m = mr && mr[0];
  if (!m) return 0;
  const sideOf = (t) => (t === 'home' || t === m.home_team ? 'home' : t === 'away' || t === m.away_team ? 'away'
    : sameTeam(t, m.home_team) ? 'home' : sameTeam(t, m.away_team) ? 'away' : null);
  const logged = { home: [], away: [] };
  for (const r of goalRows) { const s = sideOf(r.team); if (s) logged[s].push(r.minute); }
  const add = [...missingGoals(lh, logged.home), ...missingGoals(la, logged.away)].sort((x, y) => x.seconds - y.seconds);
  let added = 0;
  for (let i = 0; i < add.length; i++) {
    const g = add[i];
    const team = g.side === 'home' ? m.home_team : m.away_team;
    const at = nowSec != null ? now - Math.max(0, nowSec - g.seconds) * 1000 : now + i;
    try {
      await db.query(`INSERT INTO match_events (match_id, minute, type, team, detail, created_at, minute_exact, half) VALUES ($1,$2,'GOAL',$3,$4,$5,true,${halfSql('$1')})`, [matchId, g.minute, team, g.score, at]);
    } catch {
      await db.query(`INSERT INTO match_events (match_id, minute, type, team, detail, created_at) VALUES ($1,$2,'GOAL',$3,$4,$5)`, [matchId, g.minute, team, g.score, at]);
    }
    added++;
  }
  if (added) console.log('[provider-goals] ' + matchId + ' recovered ' + added + ' goal(s) from the provider list: ' + add.map((g) => g.side + ' ' + g.minute + "'").join(', '));
  return added;
}

// The list also carries the scorer's name: a type 40 entry whose id is "40" + the id of the type 1 goal it belongs to, with the
// player in the last field (seen 2026-11-28: "1,2,3,329826358,3,46:00;40,2,3,40329826358,3,Franck Honorat"). Goals without such an
// entry (small leagues, youth matches) simply have no name.
export function providerScorers(text) {
  const goals = new Map();
  const names = new Map();
  for (const part of String(text || '').split(';')) {
    const f = part.split(',');
    if (f.length < 6) continue;
    const type = Number(f[0]);
    const id = String(f[3]).trim();
    if (type === 1) {
      const m = /^(\d{1,3}):(\d{2})$/.exec(String(f[5]).trim());
      const side = Number(f[1]);
      if (m && (side === 1 || side === 2) && id) goals.set(id, { side: side === 1 ? 'home' : 'away', seconds: Number(m[1]) * 60 + Number(m[2]) });
    } else if (type === 40 && id.startsWith('40')) {
      const name = f.slice(5).join(',').trim();
      if (name && name.length <= 60 && !/^\d{1,3}:\d{2}$/.test(name)) names.set(id.slice(2), name);
    }
  }
  const out = [];
  for (const [id, g] of goals) { const name = names.get(id); if (name) out.push({ side: g.side, minute: Math.floor(g.seconds / 60), seconds: g.seconds, name }); }
  return out.sort((a, b) => a.seconds - b.seconds);
}

// Writes the provider's scorer names onto the GOAL rows (same side, minute within 1'); the provider is the primary source, so its
// name replaces one another source wrote. Only the player column is touched.
async function fillScorerNames(matchId, text, { db }) {
  const scorers = providerScorers(text);
  if (!scorers.length) return 0;
  const { rows: gr } = await db.query("SELECT id, team, minute, player FROM match_events WHERE match_id = $1 AND type = 'GOAL'", [matchId]);
  const open = gr || []; // the provider's name wins: it also replaces a name another source wrote first
  if (!open.length) return 0;
  const { rows: mr } = await db.query('SELECT home_team, away_team FROM matches_cache WHERE id = $1', [matchId]);
  const m = mr && mr[0];
  if (!m) return 0;
  const sideOf = (t) => (t === 'home' || t === m.home_team ? 'home' : t === 'away' || t === m.away_team ? 'away'
    : sameTeam(t, m.home_team) ? 'home' : sameTeam(t, m.away_team) ? 'away' : null);
  let named = 0;
  for (const sc of scorers) {
    let best = -1;
    for (let i = 0; i < open.length; i++) {
      const r = open[i];
      if (r.__used || sideOf(r.team) !== sc.side) continue;
      const d = Math.abs(Number(r.minute) - sc.minute);
      if (d <= 1 && (best < 0 || d < Math.abs(Number(open[best].minute) - sc.minute))) best = i;
    }
    if (best < 0) continue;
    open[best].__used = true;
    if (open[best].player === sc.name) continue; // already stored: no write
    if (/\(\s*a\.?\s*g\.?\s*\)|\bown goal\b/i.test(String(open[best].player || ''))) continue; // keep the own-goal mark another source wrote
    await db.query('UPDATE match_events SET player = $2 WHERE id = $1', [open[best].id, sc.name]);
    named++;
  }
  return named;
}

const clockSeconds = (clock) => {
  const m = /^(\d{1,3}):(\d{2})$/.exec(String(clock || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

const loggedTypes = new Set(); // evidence only: one log line per unconfirmed type code (to learn goals / red cards / substitutions)
const seen = new Map(); // match id -> last result_list handled
const SEEN_CAP = 3000;

// Corners / cards the socket path logged with OUR clock minute (rounded, and behind the real clock in stoppage time: "90+1'" for a
// corner the provider dates 94:10). The provider's list holds the real minute, so the stored one is replaced when they differ.
// Only the minute changes (never created_at / half / minute_exact); a gap above MAX_MINUTE_FIX is not trusted as the same event.
// 19.12 Osasuna - Villarreal: the socket logged Osasuna's 3rd corner at 49' while the provider's list dates it after 69' (a 30 minute gap):
// the same "Nth corner of that team" key identifies the event, so any gap is still the same event: the provider's minute always wins
// (CORNER_MINUTE_FIX_MAX, default 120 = no practical limit).
// The ORDER of events (created_at) is left alone on purpose: "Korneri i N-te" markets are settled from it.
const MAX_MINUTE_FIX = Math.max(1, Number(process.env.CORNER_MINUTE_FIX_MAX) || 120);
export function minuteCorrections(have, rows) {
  const stored = new Map((have || []).filter((h) => h.type !== 'GOAL' && h.id != null).map((h) => [h.type + ':' + h.team + ':' + h.detail, h]));
  const out = [];
  for (const r of rows) {
    const h = stored.get(r.type + ':' + r.team + ':' + r.detail);
    if (!h || h.minute == null) continue;
    const diff = Math.abs(Number(h.minute) - r.minute);
    if (diff >= 1 && diff <= MAX_MINUTE_FIX) out.push({ id: h.id, minute: r.minute });
  }
  return out;
}

// ORDER of the stored events. created_at orders the timeline and settles "Korneri i N-te" / card order markets, so it must follow the
// order the events really happened in. The provider's list is the truth: when EVERY listed event of a type is stored (same count, same
// team + running-count keys), the stored created_at values are handed out again in the provider's order (the set of timestamps is the
// same, only which event owns which changes). Any mismatch in count or keys = the list is incomplete: nothing is touched.
export function orderCorrections(have, rows, types = ['CORNER', 'YELLOW_CARD']) {
  const out = [];
  for (const type of types) {
    const listed = rows.filter((r) => r.type === type);
    const stored = (have || []).filter((h) => h.type === type && h.id != null && h.created_at != null);
    if (!listed.length || listed.length !== stored.length) continue;
    const byKey = new Map(stored.map((h) => [h.team + ':' + h.detail, h]));
    if (byKey.size !== stored.length) continue;
    const ordered = [];
    let complete = true;
    for (const r of listed) { const h = byKey.get(r.team + ':' + r.detail); if (!h) { complete = false; break; } ordered.push({ h, seconds: r.seconds }); }
    if (!complete) continue;
    // equal seconds (the list has whole minutes): keep the order already stored, so nothing flips between two cycles
    ordered.sort((a, b) => a.seconds - b.seconds || Number(a.h.created_at) - Number(b.h.created_at) || Number(a.h.id) - Number(b.h.id));
    const stamps = stored.map((h) => Number(h.created_at)).sort((a, b) => a - b);
    ordered.forEach((o, i) => { if (Number(o.h.created_at) !== stamps[i]) out.push({ id: o.h.id, created_at: stamps[i] }); });
  }
  return out;
}

// Logs the events that are not in the table yet. Same dedupe key as the game-details path (match, type, team, count), so an
// event both paths know is stored once. Cheap: nothing happens while the list is unchanged.
export async function ingestProviderEvents(matchId, resultList, currentClock, { db = pool, now = Date.now(), score = null } = {}) {
  const text = String(resultList || '');
  if (!text) return 0;
  const rows = providerEventRows(text);
  for (const e of parseResultList(text)) {
    if (TYPES[e.type] || e.type === 1 || loggedTypes.has(e.type) || loggedTypes.size > 40) continue;
    loggedTypes.add(e.type);
    console.log('[result-list-type] type=' + e.type + ' side=' + e.side + ' at=' + Math.floor(e.seconds / 60) + "' match=" + matchId + ' list=' + text.slice(0, 160));
  }
  // Corner totals for the live corner markets: refreshed on EVERY call (each live cycle), the list is the provider's full corner log.
  // Only when the list shows at least one corner: an empty / foreign list proves nothing about "0 corners".
  const home = rows.filter((r) => r.type === 'CORNER' && r.team === 'home').length;
  const away = rows.filter((r) => r.type === 'CORNER' && r.team === 'away').length;
  if (home + away > 0) setProviderCorners(matchId, home, away, now);
  const seenKey = text + '|' + (score ? score.home + '-' + score.away : '');
  if (seen.get(matchId) === seenKey) return 0;
  const nowSec = clockSeconds(currentClock);
  let added = 0;
  const hasGoals = parseResultList(text).some((e) => e.type === 1);
  if (rows.length || hasGoals) {
    // One query for what is already stored (not one per event): this runs for every live game, every cycle that the list changed.
    const { rows: have } = await db.query("SELECT type, team, detail, minute, id, created_at FROM match_events WHERE match_id = $1 AND type IN ('CORNER','YELLOW_CARD','GOAL')", [matchId]);
    const known = new Set((have || []).filter((h) => h.type !== 'GOAL').map((h) => h.type + ':' + h.team + ':' + h.detail));
    if (hasGoals) added += await reconcileGoals(matchId, text, score, (have || []).filter((h) => h.type === 'GOAL'), { db, now, nowSec });
    if (hasGoals && /(^|;)40,/.test(text)) await fillScorerNames(matchId, text, { db }).catch(() => 0);
    for (const c of minuteCorrections(have, rows)) await db.query('UPDATE match_events SET minute = $2 WHERE id = $1', [c.id, c.minute]).catch(() => null);
    for (const c of orderCorrections(have, rows)) await db.query('UPDATE match_events SET created_at = $2 WHERE id = $1', [c.id, c.created_at]).catch(() => null);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (known.has(r.type + ':' + r.team + ':' + r.detail)) continue;
      // created_at orders the timeline: put each event where it happened relative to the clock now.
      const at = nowSec != null ? now - Math.max(0, nowSec - r.seconds) * 1000 : now + i;
      try {
        await db.query(`INSERT INTO match_events (match_id, minute, type, team, detail, created_at, half) VALUES ($1,$2,$3,$4,$5,$6,${halfSql('$1')})`, [matchId, r.minute, r.type, r.team, r.detail, at]);
      } catch {
        await db.query('INSERT INTO match_events (match_id, minute, type, team, detail, created_at) VALUES ($1,$2,$3,$4,$5,$6)', [matchId, r.minute, r.type, r.team, r.detail, at]);
      }
      added++;
    }
  }
  if (seen.size >= SEEN_CAP) seen.clear();
  seen.set(matchId, seenKey);
  return added;
}
export const __resetProviderEventsForTests = () => seen.clear();
