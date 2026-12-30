// The RTP an admin chooses for the casino of HIS players (his agents' and his own): one number for every game that has an RTP.
// He is asked for it, sets it ONCE and then it is locked; only the super admin can open it again, for one new choice.
// It is the same for every player of that admin, and the RTP written in the games is this one. It never depends on who plays.
import pool from './db.js';
import { ROLE_ADMIN, isSuperAdmin } from './roles.js';

const PREFIX = 'casino_site_rtp:';
const TTL_MS = 15000;
const cache = new Map(); // admin id -> { at, value }
const parse = (s) => { try { const v = JSON.parse(s); return typeof v?.rtp === 'number' && Number.isFinite(v.rtp) && v.rtp > 0 ? v : null; } catch { return null; } };
export const clearSiteRtpCache = () => cache.clear();

/** The admin whose site this account plays on; null for the super admin and for accounts without an admin. */
export const siteOf = (row) => (isSuperAdmin(row?.role) ? null : row?.role === ROLE_ADMIN ? row.id : row?.admin_id ?? null);

/** { rtp, at, open } or null when the admin has not chosen yet. An opened choice stays in force until the new one is made. */
export async function getSiteRtp(adminId) {
  if (!adminId) return null;
  const hit = cache.get(adminId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  try {
    const { rows } = await pool.query('SELECT value FROM kv_store WHERE key = $1', [PREFIX + adminId]);
    const value = rows[0] ? parse(rows[0].value) : null;
    cache.set(adminId, { at: Date.now(), value });
    return value;
  } catch (e) {
    if (hit) return hit.value; // a database hiccup must not change the odds of a site
    throw e;
  }
}

/** Percent 1-100 as typed by the admin. Returns the saved choice, or null when it was already made (locked). */
export async function setSiteRtp(adminId, percent) {
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 1 || percent > 100) throw new Error('RTP duhet të jetë nga 1% deri në 100%');
  const value = { rtp: Math.round(percent * 100) / 10000, at: Date.now(), open: false };
  // One statement, so two clicks (or two browsers) can never both win.
  const { rowCount } = await pool.query(
    `INSERT INTO kv_store (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value WHERE kv_store.value LIKE '%"open":true%'`,
    [PREFIX + adminId, JSON.stringify(value)]);
  cache.delete(adminId);
  return rowCount === 1 ? value : null;
}

/** Super admin: the admin may choose once more. */
export async function reopenSiteRtp(adminId) {
  cache.delete(adminId);
  const now = await getSiteRtp(adminId);
  if (!now) return null;
  const value = { ...now, open: true };
  await pool.query('UPDATE kv_store SET value = $2 WHERE key = $1', [PREFIX + adminId, JSON.stringify(value)]);
  cache.delete(adminId);
  return value;
}

export async function listSiteRtp() {
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.username, k.value FROM users u LEFT JOIN kv_store k ON k.key = $1 || u.id WHERE u.role = 'ADMIN' ORDER BY u.username`, [PREFIX]);
  return rows.map((r) => { const v = r.value ? parse(r.value) : null; return { id: r.id, name: r.name, username: r.username, rtp: v?.rtp ?? null, at: v?.at ?? null, open: v?.open ?? false }; });
}
