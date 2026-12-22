// Odds trim (owner 21.12.2026). The owner switches the two buttons on for chosen admins; such an admin sets level 1 (-0.03) or
// level 2 (-0.06) for his players. Every price a player is sent (list, live, match page, WebSocket) and every price a ticket is
// checked against goes through the same functions here, so the player only ever sees the final number and the ticket is booked
// at the number he saw. Players without a trim (the default, and every admin without the switch) are untouched: no copy is made.
import jwt from 'jsonwebtoken';
import pool from './db.js';
import { JWT_SECRET } from './routes/auth.js';

export const TRIM_LEVELS = [0, 0.03, 0.06];
const MIN_PRICE = 1.01; // at or below this the provider means "suspended": never touched

export function trimOdds(odds, delta) {
  const o = Number(odds);
  if (!delta || !Number.isFinite(o) || o <= MIN_PRICE) return odds;
  return Math.min(o, Math.max(MIN_PRICE, Math.round((o - delta) * 100) / 100));
}
function trimMarkets(markets, delta) {
  if (!Array.isArray(markets)) return markets;
  return markets.map((m) => (m && Array.isArray(m.options)
    ? { ...m, options: m.options.map((o) => (o && o.odds != null ? { ...o, odds: trimOdds(o.odds, delta) } : o)) }
    : m));
}
export function trimMatch(match, delta) {
  if (!delta || !match || typeof match !== 'object') return match;
  return Array.isArray(match.markets) ? { ...match, markets: trimMarkets(match.markets, delta) } : match;
}
// { matches: [...] } | { match } | { matches, ... } -> same shape with trimmed prices; untouched body returned as is.
export function trimBody(body, delta) {
  if (!delta || !body || typeof body !== 'object') return body;
  const out = { ...body };
  if (Array.isArray(body.matches)) out.matches = body.matches.map((m) => trimMatch(m, delta));
  if (body.match) out.match = trimMatch(body.match, delta);
  return out;
}
// ODDS_CHANGED frames carry { changes: [{ oldOdds, newOdds, ... }] }
export function trimChanges(changes, delta) {
  if (!delta || !Array.isArray(changes)) return changes;
  return changes.map((c) => (c ? { ...c, oldOdds: trimOdds(c.oldOdds, delta), newOdds: trimOdds(c.newOdds, delta) } : c));
}

// ---- who gets which trim ----
// Order (owner 22.12): the player's own setting, else his agent's, else his admin's general level. A setting is a row in
// odds_trim_targets (a level 0 there means "off for this one", no row means "as the one above"). Admin rows only count while allowed.
const SETTINGS_TTL_MS = 20000;
const USER_TTL_MS = 5 * 60 * 1000;
let settings = null; // { admins: Map adminId -> level, targets: Map userId|agentId -> level, active: boolean }
let settingsAt = 0;
let settingsLoading = null;
const userInfo = new Map(); // userId -> { adminId, agentId, at }

// Pure: the level (0, 1, 2) of one player.
export function resolveTrimLevel(info, cfg) {
  if (!info || !info.adminId || !cfg || !cfg.admins.has(info.adminId)) return 0;
  if (cfg.targets.has(info.userId)) return cfg.targets.get(info.userId);
  if (info.agentId && cfg.targets.has(info.agentId)) return cfg.targets.get(info.agentId);
  return cfg.admins.get(info.adminId);
}

async function loadSettings() {
  if (settings && Date.now() - settingsAt < SETTINGS_TTL_MS) return settings;
  if (!settingsLoading) {
    settingsLoading = Promise.all([
      pool.query('SELECT admin_id, level FROM admin_odds_trim WHERE allowed = TRUE'),
      pool.query('SELECT target_id, level FROM odds_trim_targets'),
    ])
      .then(([a, t]) => {
        const admins = new Map(); const targets = new Map();
        for (const r of a.rows) admins.set(r.admin_id, Number(r.level) || 0);
        for (const r of t.rows) targets.set(r.target_id, Number(r.level) || 0);
        // nothing above level 0 anywhere (the usual state): every player answers 0 without a user lookup
        const active = [...admins.values()].some((v) => v > 0) || [...targets.values()].some((v) => v > 0);
        settings = { admins, targets, active }; settingsAt = Date.now();
        return settings;
      })
      .catch(() => settings || { admins: new Map(), targets: new Map(), active: false }) // table missing / database hiccup: no trim, never an error for the player
      .finally(() => { settingsLoading = null; });
  }
  return settingsLoading;
}
export function forgetOddsTrimCache() { settings = null; settingsAt = 0; userInfo.clear(); }

async function infoOf(userId) {
  const hit = userInfo.get(userId);
  if (hit && Date.now() - hit.at < USER_TTL_MS) return hit;
  try {
    const { rows } = await pool.query('SELECT admin_id, agent_id FROM users WHERE id = $1', [userId]);
    if (userInfo.size > 20000) userInfo.clear();
    const info = { userId, adminId: rows[0] ? rows[0].admin_id || null : null, agentId: rows[0] ? rows[0].agent_id || null : null, at: Date.now() };
    userInfo.set(userId, info);
    return info;
  } catch { return null; }
}
export async function trimDeltaForUser(userId) {
  if (!userId) return 0;
  const cfg = await loadSettings();
  if (!cfg.active) return 0;
  return TRIM_LEVELS[resolveTrimLevel(await infoOf(userId), cfg)] || 0;
}
// Public routes carry an optional bearer token: the delta of whoever it is, 0 for visitors and bad tokens.
export async function trimDeltaForRequest(req) {
  const cfg = await loadSettings();
  if (!cfg.active) return 0;
  const header = (req.headers && req.headers.authorization) || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return 0;
  try { return await trimDeltaForUser(jwt.verify(token, JWT_SECRET).id); } catch { return 0; }
}
// WebSocket: a socket's delta is read synchronously per frame, after primeSocketTrim() has filled it.
export async function primeSocketTrim(socket) {
  socket.oddsTrim = undefined;
  socket.oddsTrim = await trimDeltaForUser(socket.userId);
}
