// 365Scores Actor -- player endpoints. Thin, typed wrappers over the shared client (validation, cache, retry, budget live there).
// Every function also accepts langId / timezone (defaults: SCORES365_LANG_ID / SCORES365_TIMEZONE) and a second options
// argument { bypassCache, signal }. Each returns { data, meta } where data is the Actor's JSON exactly as received.
import { getScores365Client } from './client.js';

export const getPlayerDetails = (params = {}, opts = {}) => getScores365Client().call('player.details', params, opts); // params: { playerId }
export const getPlayerMatches = (params = {}, opts = {}) => getScores365Client().call('player.matches', params, opts); // params: { playerId }
export const getPlayerStats = (params = {}, opts = {}) => getScores365Client().call('player.stats', params, opts); // params: { playerId }
