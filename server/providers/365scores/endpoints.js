// 365Scores Actor -- the documented endpoints, as one declarative table.
// Source: the Actor's own OpenAPI/Swagger page (Server tab of superapis/365scores), as supplied by the project owner, cross-checked
// against the Actor README ("30+ endpoints, everything under /v1/, plain GET with query parameters, JSON back").
// Every endpoint requires langId (integer) and timezone (string); the client fills both from config when a caller leaves them out.
//
// `paramsVerified: false` marks the one endpoint whose parameter list was cut off in the copy of the documentation we had
// (/v1/player/stats). It is given the same parameters as its siblings (playerId + langId + timezone); the admin "Inspect"
// tool shows the Actor's answer, so a 400 from the Actor makes any mismatch visible instead of silent.
//
// ttlMs = how long a successful answer is served from the cache. Live-ish data is short, reference data is long.

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

const LANG_TZ = [
  { name: 'langId', type: 'integer', required: true },
  { name: 'timezone', type: 'timezone', required: true },
];
const p = (name, type, required = true) => ({ name, type, required });

const def = (group, name, path, summary, params, ttlMs, extra = {}) => ({
  key: group + '.' + name, group, name, path, summary, params: [...params, ...LANG_TZ], ttlMs, paramsVerified: true, ...extra,
});

export const ENDPOINTS = [
  // --- Competition
  def('competition', 'list', '/v1/competition/list', 'Competitions, optionally filtered by sport and country', [p('sportId', 'integer'), p('countryId', 'integer', false)], 12 * HOUR),
  def('competition', 'details', '/v1/competition/details', 'Details about a specific competition', [p('competitionId', 'integer')], 6 * HOUR),
  def('competition', 'fixtures', '/v1/competition/fixtures', 'Upcoming fixtures for a competition (round filtering / pagination via roundKey)', [p('competitionId', 'integer'), p('roundKey', 'string', false)], 10 * MIN),
  def('competition', 'results', '/v1/competition/results', 'Past results for a competition (round filtering / pagination via roundKey)', [p('competitionId', 'integer'), p('roundKey', 'string', false)], 10 * MIN),
  def('competition', 'standings', '/v1/competition/standings', 'Standings for a competition, optionally for a season', [p('competitionId', 'integer'), p('season', 'integer', false)], 10 * MIN),
  def('competition', 'news', '/v1/competition/news', 'News articles related to a competition', [p('competitionId', 'integer')], 30 * MIN),
  def('competition', 'stats', '/v1/competition/stats', 'Player/team statistics leaders for a competition', [p('competitionId', 'integer')], HOUR),
  def('competition', 'transfers', '/v1/competition/transfers', 'Transfers related to a competition', [p('competitionId', 'integer')], 6 * HOUR),
  def('competition', 'history', '/v1/competition/history', 'Historical winners/standings for a competition', [p('competitionId', 'integer')], 24 * HOUR),
  // --- General
  def('general', 'sports', '/v1/sports', 'Available sports', [], 24 * HOUR),
  def('general', 'countries', '/v1/countries', 'Countries, filtered by sport', [p('sportId', 'integer')], 24 * HOUR),
  { key: 'general.timezones', group: 'general', name: 'timezones', path: '/v1/timezones', summary: 'Supported timezone identifiers', params: [], ttlMs: 24 * HOUR, paramsVerified: true },
  { key: 'general.languages', group: 'general', name: 'languages', path: '/v1/languages', summary: 'Supported languages and their langId values', params: [], ttlMs: 24 * HOUR, paramsVerified: true },
  // --- Match
  def('match', 'list', '/v1/match/list', 'All matches for a sport on a given day', [p('date', 'date'), p('sportId', 'integer')], 10 * MIN, { dynamicTtl: 'matchList' }),
  def('match', 'details', '/v1/match/details', 'Detailed information about a specific match', [p('matchId', 'integer')], 20 * 1000),
  def('match', 'lineups', '/v1/match/lineups', 'Lineups (formations, starters, bench, members) for a match', [p('matchId', 'integer')], 2 * MIN),
  def('match', 'stats', '/v1/match/stats', 'Statistics (with period filters) for a match', [p('matchId', 'integer')], 30 * 1000),
  def('match', 'trends', '/v1/match/trends', 'Betting/statistical trends for a match', [p('matchId', 'integer')], 30 * MIN),
  def('match', 'news', '/v1/match/news', 'News articles related to a match', [p('matchId', 'integer')], 30 * MIN),
  def('match', 'h2h', '/v1/match/h2h', 'Head-to-head data (previous meetings) for a match', [p('matchId', 'integer')], 6 * HOUR),
  // --- Player
  def('player', 'details', '/v1/player/details', 'Player bio, career, trophies, transfers', [p('playerId', 'integer')], 12 * HOUR),
  def('player', 'matches', '/v1/player/matches', 'Recent and upcoming matches of a player', [p('playerId', 'integer')], 30 * MIN),
  def('player', 'stats', '/v1/player/stats', 'Player statistics', [p('playerId', 'integer')], HOUR, { paramsVerified: false }),
  // --- Team
  def('team', 'details', '/v1/team/details', 'Details about a team', [p('teamId', 'integer')], 12 * HOUR),
  def('team', 'results', '/v1/team/results', 'Past results for a team (round filtering / pagination via roundKey)', [p('teamId', 'integer'), p('roundKey', 'string', false)], 30 * MIN),
  def('team', 'fixtures', '/v1/team/fixtures', 'Upcoming fixtures for a team (round filtering / pagination via roundKey)', [p('teamId', 'integer'), p('roundKey', 'string', false)], 30 * MIN),
  def('team', 'standings', '/v1/team/standings', "Standings of the team's main competition", [p('teamId', 'integer')], 10 * MIN),
  def('team', 'news', '/v1/team/news', 'News articles related to a team', [p('teamId', 'integer')], 30 * MIN),
  def('team', 'bracket', '/v1/team/bracket', "Knockout bracket of the team's main competition (empty for leagues)", [p('teamId', 'integer')], 30 * MIN),
  def('team', 'stats', '/v1/team/stats', 'Statistics for a team', [p('teamId', 'integer')], HOUR),
  def('team', 'squad', '/v1/team/squad', 'Squad (players grouped by position)', [p('teamId', 'integer')], 12 * HOUR),
  def('team', 'transfers', '/v1/team/transfers', 'Transfers in/out for a team', [p('teamId', 'integer')], 6 * HOUR),
];

export const ENDPOINT_BY_KEY = new Map(ENDPOINTS.map((e) => [e.key, e]));
export const ENDPOINT_BY_PATH = new Map(ENDPOINTS.map((e) => [e.path, e]));

export class Scores365ParamError extends Error {
  constructor(message) { super(message); this.name = 'Scores365ParamError'; this.status = 400; }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TZ_RE = /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$|^UTC$|^Etc\/GMT[+-]\d{1,2}$/;
const ROUND_RE = /^[A-Za-z0-9_:.,-]{1,120}$/;

function coerce(param, raw) {
  const v = typeof raw === 'string' ? raw.trim() : raw;
  switch (param.type) {
    case 'integer': {
      const s = String(v);
      if (!/^-?\d{1,12}$/.test(s)) throw new Scores365ParamError(`${param.name} must be an integer`);
      const n = Number(s);
      if (n < 0) throw new Scores365ParamError(`${param.name} must not be negative`);
      return n;
    }
    case 'boolean': {
      const s = String(v).toLowerCase();
      if (s !== 'true' && s !== 'false') throw new Scores365ParamError(`${param.name} must be true or false`);
      return s;
    }
    case 'date': {
      const s = String(v);
      if (!DATE_RE.test(s) || Number.isNaN(Date.parse(s + 'T00:00:00Z'))) throw new Scores365ParamError(`${param.name} must be a date YYYY-MM-DD`);
      return s;
    }
    case 'timezone': {
      const s = String(v);
      if (!TZ_RE.test(s)) throw new Scores365ParamError(`${param.name} must be an IANA timezone like Europe/Berlin`);
      return s;
    }
    default: {
      const s = String(v);
      if (!ROUND_RE.test(s)) throw new Scores365ParamError(`${param.name} has unsupported characters`);
      return s;
    }
  }
}

// Validates + normalises the query of one endpoint call. Unknown parameters are refused (never forwarded blindly),
// missing required ones raise a 400 before any (billed) request leaves the server.
export function buildQuery(endpoint, params = {}, defaults = {}) {
  const allowed = new Set(endpoint.params.map((x) => x.name));
  for (const k of Object.keys(params)) {
    if (params[k] === undefined || params[k] === null || params[k] === '') continue;
    if (!allowed.has(k)) throw new Scores365ParamError(`unknown parameter "${k}" for ${endpoint.path}`);
  }
  const out = {};
  for (const prm of endpoint.params) {
    let v = params[prm.name];
    if ((v === undefined || v === null || v === '') && defaults[prm.name] !== undefined) v = defaults[prm.name];
    if (v === undefined || v === null || v === '') {
      if (prm.required) throw new Scores365ParamError(`missing required parameter "${prm.name}" for ${endpoint.path}`);
      continue;
    }
    out[prm.name] = coerce(prm, v);
  }
  return out;
}

// Stable query string (sorted keys) -- also the cache key suffix, so the same request always hits the same entry.
export function queryString(query) {
  const keys = Object.keys(query).sort();
  return keys.map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(String(query[k]))).join('&');
}

// The match list of today changes every minute (live scores); other days barely change.
export function ttlFor(endpoint, query, now = Date.now()) {
  if (endpoint.dynamicTtl === 'matchList' && query.date) {
    const day = Date.parse(query.date + 'T00:00:00Z');
    const diffDays = Math.abs(day - Date.parse(new Date(now).toISOString().slice(0, 10) + 'T00:00:00Z')) / 86400000;
    if (diffDays <= 1) return 20 * 1000;
    return 30 * MIN;
  }
  return endpoint.ttlMs;
}

// Public shape for the admin inspector (no secrets in here, just the table).
export function describeEndpoints() {
  return ENDPOINTS.map((e) => ({ key: e.key, group: e.group, name: e.name, path: e.path, summary: e.summary, params: e.params, ttlMs: e.ttlMs, paramsVerified: e.paramsVerified }));
}
