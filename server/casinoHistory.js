// "Start again from zero" for the casino figures (super admin). Nothing is deleted: the reports, the measured figures, the live
// feed and the popular games simply count from this moment on. Balances and the records of the money stay as they are, and the
// last reset can be taken back.
import pool from './db.js';

const KEY = 'casino_history_from'; const TTL_MS = 5000;
let cache = null; let cacheAt = 0;
const time = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
async function read() {
  if (cache && Date.now() - cacheAt < TTL_MS) return cache;
  try { const { rows } = await pool.query('SELECT value FROM kv_store WHERE key = $1', [KEY]); const v = rows?.[0]?.value ? JSON.parse(rows[0].value) : {}; cache = { from: time(v?.from), before: v?.before === undefined || v?.before === null ? null : time(v.before) }; }
  catch { cache = cache || { from: 0, before: null }; }
  cacheAt = Date.now(); return cache;
}
async function write(v) {
  await pool.query('INSERT INTO kv_store (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [KEY, JSON.stringify(v)]);
  cache = v; cacheAt = Date.now();
}
/** Rounds from before this moment are not counted; 0 = everything counts. */
export const historyFrom = async () => (await read()).from;
export const historyState = async () => { const s = await read(); return { from: s.from || null, canUndo: s.before !== null }; };
export async function resetHistory(now = Date.now()) { const s = await read(); await write({ from: now, before: s.from }); return historyState(); }
export async function undoReset() { const s = await read(); if (s.before === null) throw new Error('Nuk ka zerim për të kthyer'); await write({ from: s.before, before: null }); return historyState(); }
export const clearHistoryCache = () => { cache = null; };
