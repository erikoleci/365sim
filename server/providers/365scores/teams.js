// 365Scores Actor -- team endpoints. Thin, typed wrappers over the shared client (validation, cache, retry, budget live there).
// Every function also accepts langId / timezone (defaults: SCORES365_LANG_ID / SCORES365_TIMEZONE) and a second options
// argument { bypassCache, signal }. Each returns { data, meta } where data is the Actor's JSON exactly as received.
import { getScores365Client } from './client.js';

export const getTeamDetails = (params = {}, opts = {}) => getScores365Client().call('team.details', params, opts); // params: { teamId }
export const getTeamResults = (params = {}, opts = {}) => getScores365Client().call('team.results', params, opts); // params: { teamId, roundKey }
export const getTeamFixtures = (params = {}, opts = {}) => getScores365Client().call('team.fixtures', params, opts); // params: { teamId, roundKey }
export const getTeamStandings = (params = {}, opts = {}) => getScores365Client().call('team.standings', params, opts); // params: { teamId }
export const getTeamNews = (params = {}, opts = {}) => getScores365Client().call('team.news', params, opts); // params: { teamId }
export const getTeamBracket = (params = {}, opts = {}) => getScores365Client().call('team.bracket', params, opts); // params: { teamId }
export const getTeamStats = (params = {}, opts = {}) => getScores365Client().call('team.stats', params, opts); // params: { teamId }
export const getTeamSquad = (params = {}, opts = {}) => getScores365Client().call('team.squad', params, opts); // params: { teamId }
export const getTeamTransfers = (params = {}, opts = {}) => getScores365Client().call('team.transfers', params, opts); // params: { teamId }
