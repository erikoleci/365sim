// 1xBet Actor endpoints used by the odds fill. Verified on the Actor's Server tab (Apify Console) on 16.12.2026 with real
// requests: /v1/prematch/championships (grouped by country, each { id, name, totalMatches }), /v1/prematch/championship-matches
// (each { id, startTimestamp, team1.name, team2.name, ... }) and /v1/match/odds (tabs [{ id, name, odds: [{ groupId, name,
// outcomes: [{ name, parameter, odd }] }] }]: "Corners", "Corners. 1st half", "Yellow Cards", ... ; card tabs appear on match day).
const MIN = 60000;
const p = (name, type, required = true) => ({ name, type, required });
const LANG = p('lang', 'string', false);
export const XBET_ENDPOINTS = [
  { key: 'prematch.championships', path: '/v1/prematch/championships', params: [p('sportId', 'integer'), LANG], ttlMs: 6 * 60 * MIN, paramsVerified: true },
  { key: 'prematch.championship-matches', path: '/v1/prematch/championship-matches', params: [p('championshipId', 'integer'), LANG], ttlMs: 10 * MIN, paramsVerified: true },
  { key: 'match.odds', path: '/v1/match/odds', params: [p('matchId', 'integer'), p('groupIds', 'string', false), p('mainOnly', 'boolean', false), LANG], ttlMs: 3 * MIN, paramsVerified: true },
];
export const XBET_BY_KEY = new Map(XBET_ENDPOINTS.map((e) => [e.key, e]));
export const XBET_BY_PATH = new Map(XBET_ENDPOINTS.map((e) => [e.path, e]));
