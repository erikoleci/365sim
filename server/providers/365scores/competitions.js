// 365Scores Actor -- competition endpoints. Thin, typed wrappers over the shared client (validation, cache, retry, budget live there).
// Every function also accepts langId / timezone (defaults: SCORES365_LANG_ID / SCORES365_TIMEZONE) and a second options
// argument { bypassCache, signal }. Each returns { data, meta } where data is the Actor's JSON exactly as received.
import { getScores365Client } from './client.js';

export const getCompetitions = (params = {}, opts = {}) => getScores365Client().call('competition.list', params, opts); // params: { sportId, countryId }
export const getCompetitionDetails = (params = {}, opts = {}) => getScores365Client().call('competition.details', params, opts); // params: { competitionId }
export const getCompetitionFixtures = (params = {}, opts = {}) => getScores365Client().call('competition.fixtures', params, opts); // params: { competitionId, roundKey }
export const getCompetitionResults = (params = {}, opts = {}) => getScores365Client().call('competition.results', params, opts); // params: { competitionId, roundKey }
export const getCompetitionStandings = (params = {}, opts = {}) => getScores365Client().call('competition.standings', params, opts); // params: { competitionId, season }
export const getCompetitionNews = (params = {}, opts = {}) => getScores365Client().call('competition.news', params, opts); // params: { competitionId }
export const getCompetitionStats = (params = {}, opts = {}) => getScores365Client().call('competition.stats', params, opts); // params: { competitionId }
export const getCompetitionTransfers = (params = {}, opts = {}) => getScores365Client().call('competition.transfers', params, opts); // params: { competitionId }
export const getCompetitionHistory = (params = {}, opts = {}) => getScores365Client().call('competition.history', params, opts); // params: { competitionId }
