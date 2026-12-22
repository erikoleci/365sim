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
const SETTINGS_TTL_MS = 20000;
const USER_TTL_MS = 5 * 60 * 1000;
let settings = null; // Map adminId -> delta
let settingsAt = 0;
let settingsLoading = null;
const userAdmin = new Map(); // userId -> { adminId, at }

async function loadSettings() {
  if (settings && Date.now() - settingsAt < SETTINGS_TTL_MS) return settings;
  if (!settingsLoading) {
    settingsLoading = pool.query('SELECT admin_id, allowed, level FROM admin_odds_trim WHERE allowed = TRUE AND level > 0')
      .then(({ rows }) => {
        const m = new Map();
        for (const r of rows) m.set(r.admin_id, TRIM_LEVELS[r.level] || 0);
        settings = m; settingsAt = Date.now();
        return m;
      })
      .catch(() => settings || new Map()) // table not there yet / database hiccup: no trim, never an error for the player
      .finally(() => { settingsLoading = null; });
  }
  return settingsLoading;
}
export function forgetOddsTrimCache() { settings = null; settingsAt = 0; }

async function adminOf(userId) {
  const hit = userAdmin.get(userId);
  if (hit && Date.now() - hit.at < USER_TTL_MS) return hit.adminId;
  try {
    const { rows } = await pool.query('SELECT admin_id FROM users WHERE id = $1', [userId]);
    if (userAdmin.size > 20000) userAdmin.clear();
    const adminId = rows[0] ? rows[0].admin_id || null : null;
    userAdmin.set(userId, { adminId, at: Date.now() });
    return adminId;
  } catch { return null; }
}
export async function trimDeltaForUser(userId) {
  if (!userId) return 0;
  const all = await loadSettings();
  if (!all.size) return 0; // nobody has a trim: no user lookup at all
  const adminId = await adminOf(userId);
  return (adminId && all.get(adminId)) || 0;
}
// Public routes carry an optional bearer token: the delta of whoever it is, 0 for visitors and bad tokens.
export async function trimDeltaForRequest(req) {
  const all = await loadSettings();
  if (!all.size) return 0;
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
