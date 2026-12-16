// 1xBet odds fill: corner and yellow-card markets for matches LondonPro365 leaves without them -- and ONLY when needed.
//
// "Needed" = a pre-match game that kicks off within XBET_HORIZON_HOURS AND (somebody opened it in the last XBET_DEMAND_TTL_MIN
// minutes, or its league is listed in XBET_LEAGUES) AND LondonPro365 has no corner / card totals for it. Nothing else is ever
// requested: no idle polling of the whole catalogue. In play nothing is fetched (marketRules keeps corner / card totals closed
// in play), so live costs nothing.
//
// Requests per needed match: championship list (1 per 6 h for all), championship matches (1 per league per 10 min), odds
// (1 per match every XBET_REFRESH_MIN, every XBET_REFRESH_NEAR_MIN in the last 2 hours). Hard cap: XBET_DAILY_MAX a day.
//
// Writes: the 1xBet markets (keys "x1x_...") go into matches_cache.raw_json under the same per-match lock the LondonPro365
// writer uses, so the board, the odds check at bet placement and settlement (by market name, see markets.js) all see them.
// LondonPro365's own markets are never changed; if it starts offering corners / cards itself, the 1xBet ones are removed.
import pool from '../../db.js';
import { Scores365Client } from '../365scores/client.js';
import { xbetConfig } from './config.js';
import { XBET_BY_KEY, XBET_BY_PATH } from './endpoints.js';
import { parseChampionships, pickChampionships, parseChampionshipMatches, findXbetMatch, convertOdds, injectMarkets, providerHas } from './markets.js';
import { withDbLock } from '../../london365/persist.js';

const SETTING_KEY = 'xbet_odds_fill_enabled';

let client = null;
export function getXbetClient() {
  if (!client) client = new Scores365Client({ configFn: xbetConfig, endpointsByKey: XBET_BY_KEY, endpointsByPath: XBET_BY_PATH, defaultsFor: (ep, cfg) => ({ lang: cfg.lang }), label: '1xbet' });
  return client;
}
export const __setXbetClientForTests = (c) => { client = c; };

// ---- demand: matches somebody looked at --------------------------------------------------------------------------
const demand = new Map(); // matchId -> last seen ms
export function noteXbetDemand(matchId, now = Date.now()) {
  if (!matchId) return;
  demand.delete(matchId);
  demand.set(matchId, now);
  if (demand.size > 3000) demand.delete(demand.keys().next().value);
}

class XbetOddsFill {
  constructor() {
    this.timer = null;
    this.stopped = true;
    this.busy = null;
    this.setting = { at: 0, value: null };
    this.perMatch = new Map(); // matchId -> { xbetId, fetchedAt, noMatchUntil, filled }
    this.state = { lastRunAt: null, lastSuccessAt: null, lastError: null, lastCycle: null, totals: { oddsRequests: 0, matchesFilled: 0, marketsAdded: 0, notFound: 0 } };
  }

  async settingEnabled() {
    if (Date.now() - this.setting.at < 30000 && this.setting.value !== null) return this.setting.value;
    try {
      const { rows } = await pool.query('SELECT value FROM kv_store WHERE key = $1', [SETTING_KEY]);
      this.setting = { at: Date.now(), value: rows[0] ? rows[0].value !== 'false' : true };
    } catch { this.setting = { at: Date.now(), value: this.setting.value ?? true }; }
    return this.setting.value;
  }
  async setEnabled(v) {
    await pool.query('INSERT INTO kv_store (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [SETTING_KEY, v ? 'true' : 'false']);
    this.setting = { at: Date.now(), value: Boolean(v) };
    return Boolean(v);
  }
  async isEnabled() {
    const cfg = xbetConfig();
    return cfg.hasToken && cfg.enabledByEnv && (await this.settingEnabled());
  }

  start() {
    const cfg = xbetConfig();
    if (!cfg.hasToken || !cfg.enabledByEnv) { if (cfg.enabledByEnv) console.log('[1xbet] XBET_ODDS_FILL=1 but no Apify token -- off'); return false; }
    if (!this.stopped) return true;
    this.stopped = false;
    getXbetClient().revive();
    const tick = () => {
      this.timer = null;
      this.run().catch(() => {}).finally(() => { if (!this.stopped) { this.timer = setTimeout(tick, xbetConfig().intervalMs); this.timer.unref?.(); } });
    };
    this.timer = setTimeout(tick, 40000);
    this.timer.unref?.();
    console.log(`[1xbet] corner / yellow-card odds fill on (only for opened or listed matches without them), budget ${cfg.dailyMax} requests/day`);
    return true;
  }
  async stop() {
    this.stopped = true;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    getXbetClient().abortAll();
    if (this.busy) await Promise.race([this.busy.catch(() => {}), new Promise((r) => setTimeout(r, 4000).unref?.())]);
  }

  async run({ force = false, matchIds = null } = {}) {
    if (this.busy) return { skipped: 'already running' };
    if (!force && !(await this.isEnabled())) return { skipped: 'disabled' };
    this.busy = this.cycle({ matchIds }).finally(() => { this.busy = null; });
    return this.busy;
  }

  async cycle({ matchIds }) {
    const cfg = xbetConfig();
    const api = getXbetClient();
    const now = Date.now();
    this.state.lastRunAt = now;
    const out = { candidates: 0, needed: 0, linked: 0, notFound: 0, oddsRequests: 0, filled: 0, marketsAdded: 0, providerHas: 0, errors: [] };
    try {
      for (const [id, at] of demand) if (now - at > cfg.demandTtlMin * 60000) demand.delete(id);
      const ids = matchIds || [...demand.keys()];
      if (!ids.length && !cfg.leagues.length) { this.state.lastCycle = { ...out, at: now, note: 'nothing needed' }; return this.state.lastCycle; }
      const { rows } = await pool.query(
        `SELECT id, league, home_team, away_team, start_time, raw_json FROM matches_cache
          WHERE status = 'UPCOMING' AND start_time::timestamptz BETWEEN $1::timestamptz AND $2::timestamptz
            AND (id = ANY($3::text[]) OR league = ANY($4::text[]))
          ORDER BY start_time LIMIT 200`,
        [new Date(now + 2 * 60000).toISOString(), new Date(now + cfg.horizonHours * 3600000).toISOString(), ids, cfg.leagues]
      );
      out.candidates = rows.length;
      const todo = [];
      for (const r of rows) {
        let ev; try { ev = JSON.parse(r.raw_json); } catch { continue; }
        const kinds = ['corners', 'yellow'].filter((k) => !providerHas(ev, k));
        if (!kinds.length) { out.providerHas++; continue; }
        const st = this.perMatch.get(r.id) || {};
        if (st.noMatchUntil && now < st.noMatchUntil) continue;
        const nearKickoff = Date.parse(r.start_time) - now < 2 * 3600000;
        const gap = (nearKickoff ? cfg.refreshNearMin : cfg.refreshMin) * 60000;
        if (st.fetchedAt && now - st.fetchedAt < gap) continue;
        todo.push({ r, kinds, st });
      }
      out.needed = todo.length;
      if (!todo.length) { this.state.lastCycle = { ...out, at: now }; this.state.lastSuccessAt = now; return this.state.lastCycle; }

      const champs = parseChampionships((await api.call('prematch.championships', { sportId: cfg.sportId })).data);
      const listCache = new Map();
      for (const { r, kinds, st } of todo.slice(0, cfg.oddsPerCycle)) {
        try {
          if (!st.xbetId) {
            let found = null;
            for (const ch of pickChampionships(champs, r.league)) {
              if (!listCache.has(ch.id)) listCache.set(ch.id, parseChampionshipMatches((await api.call('prematch.championship-matches', { championshipId: ch.id })).data));
              found = findXbetMatch(r, listCache.get(ch.id), cfg.kickoffToleranceMin);
              if (found) break;
            }
            if (!found) { out.notFound++; this.perMatch.set(r.id, { ...st, noMatchUntil: now + 60 * 60000 }); continue; }
            st.xbetId = found.id;
            out.linked++;
          }
          const { data } = await api.call('match.odds', { matchId: st.xbetId, groupIds: '4,5,6', mainOnly: 'false' }, { bypassCache: true });
          out.oddsRequests++;
          st.fetchedAt = now;
          this.perMatch.set(r.id, st);
          const converted = convertOdds(data, kinds);
          const summary = await this.write(r.id, converted, kinds);
          if (summary && summary.added) { out.filled++; out.marketsAdded += summary.added; st.filled = { at: now, added: summary.added }; }
        } catch (err) {
          out.errors.push({ matchId: r.id, message: err.message, code: err.code || null });
          if (['BUDGET_EXHAUSTED', 'BREAKER_OPEN', 'NO_TOKEN', 'ABORTED'].includes(err.code)) break;
        }
      }
      this.prune(now);
      this.state.totals.oddsRequests += out.oddsRequests;
      this.state.totals.matchesFilled += out.filled;
      this.state.totals.marketsAdded += out.marketsAdded;
      this.state.totals.notFound += out.notFound;
      this.state.lastSuccessAt = now;
      this.state.lastCycle = { ...out, at: now };
      if (out.filled || out.errors.length) console.log('[1xbet] ' + JSON.stringify(this.state.lastCycle));
      return this.state.lastCycle;
    } catch (err) {
      this.state.lastError = { at: now, message: String(err.message || err).slice(0, 300), code: err.code || null };
      return { error: this.state.lastError };
    }
  }

  // Under the LondonPro365 per-match lock: re-read the CURRENT raw_json (it may have changed since the cycle started), inject, write
  // only when something changed, and only while the match is still pre-match.
  async write(matchId, converted, kinds) {
    return withDbLock(matchId, async () => {
      const { rows } = await pool.query("SELECT raw_json FROM matches_cache WHERE id = $1 AND status = 'UPCOMING'", [matchId]);
      if (!rows[0]) return null;
      const ev = JSON.parse(rows[0].raw_json);
      const { ev: next, summary } = injectMarkets(ev, converted, kinds);
      const json = JSON.stringify(next);
      if (json === rows[0].raw_json) return { ...summary, added: 0 };
      await pool.query("UPDATE matches_cache SET raw_json = $2 WHERE id = $1 AND status = 'UPCOMING'", [matchId, json]);
      return summary;
    });
  }

  prune(now) {
    for (const [id, st] of this.perMatch) if ((st.fetchedAt || 0) < now - 2 * 86400000 && (st.noMatchUntil || 0) < now) this.perMatch.delete(id);
  }

  status() {
    const cfg = xbetConfig();
    const c = getXbetClient().snapshot();
    return {
      configured: cfg.hasToken, envEnabled: cfg.enabledByEnv, settingEnabled: this.setting.value, running: !this.stopped, busy: Boolean(this.busy),
      demandMatches: demand.size, trackedMatches: this.perMatch.size, leagues: cfg.leagues,
      ...this.state,
      requests: { usedToday: c.usedToday, dailyMax: c.dailyMax, total: c.requests, failures: c.failures, lastError: c.lastError, breakerOpen: c.breakerOpen, byEndpoint: c.byEndpoint },
      config: { horizonHours: cfg.horizonHours, demandTtlMin: cfg.demandTtlMin, refreshMin: cfg.refreshMin, refreshNearMin: cfg.refreshNearMin, oddsPerCycle: cfg.oddsPerCycle, intervalMs: cfg.intervalMs },
    };
  }
}

let shared = null;
export function getXbetOddsFill() {
  if (!shared) shared = new XbetOddsFill();
  return shared;
}
export const __newXbetFillForTests = () => new XbetOddsFill();
export const __demandForTests = demand;
