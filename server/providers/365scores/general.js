// 365Scores Actor -- general endpoints. Thin, typed wrappers over the shared client (validation, cache, retry, budget live there).
// Every function also accepts langId / timezone (defaults: SCORES365_LANG_ID / SCORES365_TIMEZONE) and a second options
// argument { bypassCache, signal }. Each returns { data, meta } where data is the Actor's JSON exactly as received.
import { getScores365Client } from './client.js';

export const getSports = (params = {}, opts = {}) => getScores365Client().call('general.sports', params, opts); // params: {}
export const getCountries = (params = {}, opts = {}) => getScores365Client().call('general.countries', params, opts); // params: { sportId }
export const getTimezones = (params = {}, opts = {}) => getScores365Client().call('general.timezones', params, opts); // params: {}
export const getLanguages = (params = {}, opts = {}) => getScores365Client().call('general.languages', params, opts); // params: {}
