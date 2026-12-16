// 365Scores Actor -- match endpoints. Thin, typed wrappers over the shared client (validation, cache, retry, budget live there).
// Every function also accepts langId / timezone (defaults: SCORES365_LANG_ID / SCORES365_TIMEZONE) and a second options
// argument { bypassCache, signal }. Each returns { data, meta } where data is the Actor's JSON exactly as received.
import { getScores365Client } from './client.js';

export const getMatchesByDate = (params = {}, opts = {}) => getScores365Client().call('match.list', params, opts); // params: { date, sportId }
export const getMatchDetails = (params = {}, opts = {}) => getScores365Client().call('match.details', params, opts); // params: { matchId }
export const getMatchLineups = (params = {}, opts = {}) => getScores365Client().call('match.lineups', params, opts); // params: { matchId }
export const getMatchStats = (params = {}, opts = {}) => getScores365Client().call('match.stats', params, opts); // params: { matchId }
export const getMatchTrends = (params = {}, opts = {}) => getScores365Client().call('match.trends', params, opts); // params: { matchId }
export const getMatchNews = (params = {}, opts = {}) => getScores365Client().call('match.news', params, opts); // params: { matchId }
export const getMatchH2H = (params = {}, opts = {}) => getScores365Client().call('match.h2h', params, opts); // params: { matchId }
