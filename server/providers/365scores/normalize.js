// Defensive normalisation of 365Scores Actor answers.
//
// IMPORTANT: the Actor documentation we have lists paths and parameters but NO response schemas, and the Actor host could not be
// reached from the development environment, so the exact JSON shape is UNVERIFIED. These readers therefore:
//   - accept the field names of the public 365Scores web API (games[], homeCompetitor/awayCompetitor, startTime, statusGroup,
//     statusText/shortStatusText, gameTime, score = -1 when there is none) AND common re-shaped aliases (matches[], homeTeam,
//     home, status.short, ...), inside an optional { data } / { result } envelope;
//   - never invent a value: a field that is not found is null, and null never overwrites stored data (see store.js);
//   - classify a status as UNKNOWN when its text is not recognised -- UNKNOWN never drives any action;
//   - report which field names were actually used (`shape`), so the admin panel shows how the real answers were read.

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const first = (...vals) => { for (const v of vals) if (v !== undefined && v !== null && v !== '') return v; return null; };

export function unwrap(data) {
  let d = data;
  for (let i = 0; i < 2; i++) {
    if (isObj(d) && !Array.isArray(d.games) && !Array.isArray(d.matches) && (isObj(d.data) || Array.isArray(d.data))) d = d.data;
    else if (isObj(d) && !Array.isArray(d.games) && !Array.isArray(d.matches) && (isObj(d.result) || Array.isArray(d.result))) d = d.result;
  }
  return d;
}

const GAME_LIST_KEYS = ['games', 'matches', 'events', 'fixtures', 'items', 'results'];
export function extractGames(data) {
  const d = unwrap(data);
  if (Array.isArray(d)) return { games: d.filter(isObj), path: '$' };
  if (!isObj(d)) return { games: [], path: null };
  for (const k of GAME_LIST_KEYS) if (Array.isArray(d[k])) return { games: d[k].filter(isObj), path: k };
  return { games: [], path: null };
}

export function extractSingleGame(data) {
  const d = unwrap(data);
  if (!isObj(d)) return { game: null, path: null };
  for (const k of ['game', 'match', 'event', 'fixture']) if (isObj(d[k])) return { game: d[k], path: k };
  if (first(d.id, d.gameId, d.matchId) != null && (d.homeCompetitor || d.homeTeam || d.home)) return { game: d, path: '$' };
  return { game: null, path: null };
}

function lookupTables(data) {
  const d = unwrap(data);
  const comps = new Map();
  const countries = new Map();
  if (isObj(d)) {
    for (const c of Array.isArray(d.countries) ? d.countries : []) if (isObj(c) && c.id != null) countries.set(Number(c.id), first(c.name, c.displayName));
    for (const c of Array.isArray(d.competitions) ? d.competitions : []) if (isObj(c) && c.id != null) comps.set(Number(c.id), { name: first(c.name, c.displayName, c.longName), countryId: c.countryId != null ? Number(c.countryId) : null });
  }
  return { comps, countries };
}

const score = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && Number.isInteger(n) ? n : null; // 365Scores uses -1 for "no score yet"
};
const intOrNull = (v) => { const n = Number(v); return v !== null && v !== '' && Number.isFinite(n) ? Math.trunc(n) : null; };

function side(g, which) {
  const keys = which === 'home' ? ['homeCompetitor', 'homeTeam', 'home'] : ['awayCompetitor', 'awayTeam', 'away'];
  for (const k of keys) if (isObj(g[k])) return { obj: g[k], key: k };
  if (isObj(g.teams) && isObj(g.teams[which])) return { obj: g.teams[which], key: 'teams.' + which };
  if (Array.isArray(g.competitors)) {
    const idx = which === 'home' ? 0 : 1;
    const c = g.competitors.find((x) => isObj(x) && (x.homeAway === which || x.side === which)) || g.competitors[idx];
    if (isObj(c)) return { obj: c, key: 'competitors[' + which + ']' };
  }
  return { obj: null, key: null };
}

// ---------------- status ----------------
// Kinds: SCHEDULED, DELAYED, LIVE, HALFTIME, EXTRA_TIME, PENALTIES (shoot-out in progress), FINISHED (regular time),
// FINISHED_AET, FINISHED_PEN, POSTPONED, CANCELLED, ABANDONED, SUSPENDED, UNKNOWN.
export const LIVE_KINDS = new Set(['LIVE', 'HALFTIME', 'EXTRA_TIME', 'PENALTIES']);
export const FINISHED_KINDS = new Set(['FINISHED', 'FINISHED_AET', 'FINISHED_PEN']);
export const TERMINAL_KINDS = new Set([...FINISHED_KINDS, 'CANCELLED', 'ABANDONED']);

export function statusKind({ text = null, short = null, group = null } = {}) {
  const rules = [
    [/postpon|\bpst\b/, 'POSTPONED'],
    [/cancel|\bcanc?\b/, 'CANCELLED'],
    [/abandon|\babd\b/, 'ABANDONED'],
    [/suspend|interrupt|\bsusp\b|\bint\b/, 'SUSPENDED'],
    [/after pen|\bap\b|\bpen\b(?!alt)|penalties.*(ended|final)|ended.*penalt/, 'FINISHED_PEN'],
    [/after (et|extra)|\baet\b|a\.e\.t/, 'FINISHED_AET'],
    [/half.?time|\bht\b/, 'HALFTIME'],
    [/penalt(y|ies) shoot|shoot-?out|^penalties/, 'PENALTIES'],
    [/extra time|\bet\b|et break|1st et|2nd et/, 'EXTRA_TIME'],
    [/\bended\b|\bfinal\b|\bft\b|full.?time|finished/, 'FINISHED'],
    [/delay/, 'DELAYED'],
    [/1st half|2nd half|first half|second half|\blive\b|in play|\b1h\b|\b2h\b/, 'LIVE'],
    [/scheduled|not started|\bns\b|upcoming|\btbd\b|\btba\b/, 'SCHEDULED'],
  ];
  // The long text decides first; the short code only when the text says nothing we recognise.
  for (const part of [text, short]) {
    const s = String(part || '').toLowerCase().trim();
    if (!s) continue;
    for (const [re, kind] of rules) if (re.test(s)) return { kind, source: 'text' };
  }
  // Fallback: 365Scores statusGroup (public web API: 2 scheduled, 3 live, 4 ended). Unverified for this Actor -> marked weak.
  const gnum = Number(group);
  if (gnum === 2) return { kind: 'SCHEDULED', source: 'group' };
  if (gnum === 3) return { kind: 'LIVE', source: 'group' };
  if (gnum === 4) return { kind: 'FINISHED', source: 'group' };
  return { kind: 'UNKNOWN', source: null };
}

export function normalizeGame(g, tables = { comps: new Map(), countries: new Map() }) {
  if (!isObj(g)) return null;
  const id = intOrNull(first(g.id, g.gameId, g.matchId));
  if (id == null) return null;
  const h = side(g, 'home');
  const a = side(g, 'away');
  const statusObj = isObj(g.status) ? g.status : null;
  const statusText = first(g.statusText, statusObj && (statusObj.long || statusObj.text || statusObj.name), typeof g.status === 'string' ? g.status : null);
  const shortStatus = first(g.shortStatusText, statusObj && statusObj.short);
  const group = first(g.statusGroup, statusObj && statusObj.group);
  const st = statusKind({ text: statusText, short: shortStatus, group });
  const compId = intOrNull(first(g.competitionId, isObj(g.competition) ? g.competition.id : null));
  const comp = compId != null ? tables.comps.get(compId) : null;
  const startRaw = first(g.startTime, g.start_time, g.startDate, g.kickoff, g.date);
  const startMs = startRaw != null ? Date.parse(startRaw) : NaN;
  const gameTime = Number(first(g.gameTime, g.minute, g.elapsed));
  const homeScore = score(first(h.obj && h.obj.score, g.homeScore, isObj(g.score) ? g.score.home : null));
  const awayScore = score(first(a.obj && a.obj.score, g.awayScore, isObj(g.score) ? g.score.away : null));
  const countryId = intOrNull(first(comp && comp.countryId, isObj(g.competition) ? g.competition.countryId : null));
  return {
    externalId: id,
    sportId: intOrNull(g.sportId),
    competitionId: compId,
    competitionName: first(g.competitionDisplayName, isObj(g.competition) ? first(g.competition.name, g.competition.displayName) : null, comp && comp.name),
    countryName: first(countryId != null ? tables.countries.get(countryId) : null, isObj(g.country) ? g.country.name : null),
    startTime: Number.isFinite(startMs) ? new Date(startMs).toISOString() : null,
    statusKind: st.kind,
    statusSource: st.source,
    statusText: statusText != null ? String(statusText).slice(0, 80) : (shortStatus != null ? String(shortStatus).slice(0, 80) : null),
    statusGroup: intOrNull(group),
    minute: Number.isFinite(gameTime) && gameTime >= 0 ? String(Math.trunc(gameTime)) : (g.gameTimeDisplay ? String(g.gameTimeDisplay).slice(0, 16) : null),
    homeTeamId: intOrNull(h.obj && h.obj.id),
    homeTeam: h.obj ? first(h.obj.name, h.obj.longName, h.obj.displayName, h.obj.shortName) : first(g.homeTeamName),
    awayTeamId: intOrNull(a.obj && a.obj.id),
    awayTeam: a.obj ? first(a.obj.name, a.obj.longName, a.obj.displayName, a.obj.shortName) : first(g.awayTeamName),
    homeScore,
    awayScore,
    homePenalties: score(first(h.obj && (h.obj.penaltiesScore ?? h.obj.penaltyScore), isObj(g.penalties) ? g.penalties.home : null)),
    awayPenalties: score(first(a.obj && (a.obj.penaltiesScore ?? a.obj.penaltyScore), isObj(g.penalties) ? g.penalties.away : null)),
    homeAwayInverted: g.isHomeAwayInverted === true,
    hasLineups: g.hasLineups === true || g.lineupsStatus > 0 || null,
    hasStats: g.hasStats === true || null,
    shape: { home: h.key, away: a.key, start: startRaw != null ? 'ok' : null, status: statusText != null ? 'text' : (group != null ? 'group' : null) },
  };
}

export function normalizeMatchList(data) {
  const { games, path } = extractGames(data);
  const tables = lookupTables(data);
  const out = [];
  let dropped = 0;
  for (const g of games) {
    const n = normalizeGame(g, tables);
    if (n && n.homeTeam && n.awayTeam && n.startTime) out.push(n); else dropped++;
  }
  return { matches: out, shape: { gamesPath: path, rawCount: games.length, usable: out.length, dropped } };
}

export function normalizeMatchDetails(data) {
  const { game, path } = extractSingleGame(data);
  if (!game) return { match: null, events: [], shape: { gamePath: null } };
  const tables = lookupTables(data);
  const match = normalizeGame(game, tables);
  const events = match ? normalizeEvents(game, match, unwrap(data)) : [];
  return { match, events, shape: { gamePath: path, events: events.length } };
}

// ---------------- events ----------------
function eventKind(e) {
  const et = isObj(e.eventType) ? e.eventType : null;
  const s = String(first(et && et.name, e.type, e.eventTypeName, e.name) || '').toLowerCase();
  const sub = String(first(et && (et.subTypeName || et.subType), e.subType, e.detail) || '').toLowerCase();
  if (/goal/.test(s)) {
    if (/own/.test(sub) || /own/.test(s)) return 'OWN_GOAL';
    if (/missed|saved/.test(sub)) return 'MISSED_PENALTY';
    if (/penalty/.test(sub) || /penalty/.test(s)) return 'PENALTY_GOAL';
    return 'GOAL';
  }
  if (/missed penalty|penalty miss/.test(s)) return 'MISSED_PENALTY';
  if (/second yellow|2nd yellow|yellow.?red/.test(s + ' ' + sub)) return 'SECOND_YELLOW';
  if (/red/.test(s)) return 'RED_CARD';
  if (/yellow/.test(s)) return 'YELLOW_CARD';
  if (/subst/.test(s)) return 'SUBSTITUTION';
  if (/var/.test(s)) return 'VAR';
  return s ? 'OTHER' : null;
}

export function normalizeEvents(game, match, root = {}) {
  const list = Array.isArray(game.events) ? game.events : Array.isArray(root && root.events) ? root.events : [];
  const members = new Map();
  for (const src of [game.members, root && root.members]) {
    if (Array.isArray(src)) for (const m of src) if (isObj(m) && m.id != null) members.set(Number(m.id), first(m.name, m.shortName));
  }
  const out = [];
  const seenKeys = new Map();
  for (const e of list) {
    if (!isObj(e)) continue;
    const type = eventKind(e);
    if (!type) continue;
    const compId = intOrNull(first(e.competitorId, isObj(e.team) ? e.team.id : null));
    let sideName = null;
    if (compId != null && compId === match.homeTeamId) sideName = 'home';
    else if (compId != null && compId === match.awayTeamId) sideName = 'away';
    else if (e.side === 'home' || e.side === 'away') sideName = e.side;
    const minuteRaw = Number(first(e.gameTime, e.minute, e.time));
    const minute = Number.isFinite(minuteRaw) ? Math.trunc(minuteRaw) : null;
    const playerId = intOrNull(first(e.playerId, isObj(e.player) ? e.player.id : null));
    const player = first(isObj(e.player) ? e.player.name : null, e.playerName, playerId != null ? members.get(playerId) : null);
    const provId = first(e.id, e.eventId);
    // Stable identity: the provider's own id when it has one, otherwise what cannot change for the same real event.
    // `n` separates two genuinely different events that share all of that (two subs of one side at the same minute, unknown player).
    const base = provId != null ? 'id:' + provId : [type, sideName || '-', minute ?? '-', playerId ?? (player || '-'), first(e.order, e.num) ?? '-'].join('|');
    const n = (seenKeys.get(base) || 0) + 1;
    seenKeys.set(base, n);
    out.push({ key: n > 1 ? base + '#' + n : base, type, side: sideName, minute, player: player ? String(player).slice(0, 120) : null, detail: first(isObj(e.eventType) ? e.eventType.subTypeName : null, e.detail) });
  }
  return out;
}

// A compact, size-capped copy of a stats / lineups answer for storage (the full answer is always available live).
export function compactJson(value, maxBytes = 48 * 1024) {
  if (value == null) return null;
  const s = JSON.stringify(unwrap(value));
  if (s.length <= maxBytes) return s;
  return JSON.stringify({ truncated: true, bytes: s.length });
}
