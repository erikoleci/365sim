// Greyhound races on videos: database and files.
import fs from 'node:fs';
import path from 'node:path';
import { randomInt, randomUUID } from 'node:crypto';
import pool from '../db.js';
import { CASINO_MODES, canOpenCasino } from '../casinoAccess.js';
import { walletColumn } from '../ledger.js';
import * as eng from './engine.js';

export const GAME = 'greyhounds';
export const DIR = process.env.GREYHOUND_DIR || path.resolve('server/data/greyhounds');
export const FILE_RE = /^[0-9a-f-]{36}\.mp4$/;
const ACCESS_KEY = 'greyhounds_access';

/** Who sees the game, with the same three answers as the casino: 'off', 'super' (only the super admin) or 'all'. Not set or unreadable -> 'super'. */
export async function getAccess() {
  try { const { rows } = await pool.query('SELECT value FROM kv_store WHERE key = $1', [ACCESS_KEY]); return CASINO_MODES.includes(rows[0]?.value) ? rows[0].value : 'super'; } catch { return 'super'; }
}
export async function setAccess(mode) {
  if (!CASINO_MODES.includes(mode)) throw new Error('invalid mode');
  await pool.query('INSERT INTO kv_store (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [ACCESS_KEY, mode]);
  return mode;
}
export const canSee = async (role) => canOpenCasino(await getAccess(), role);
/** The super admin can look at the game with a single video, marked or not, before the library is big enough to play. */
export async function previewVideo(round) {
  const { rows } = await pool.query('SELECT file, finish, start_ms, end_ms, cover_top FROM greyhound_videos ORDER BY id');
  return rows.length ? rows[round % rows.length] : null;
}
export async function activeVideos() {
  const { rows } = await pool.query('SELECT id, file, finish, start_ms, end_ms, cover_top FROM greyhound_videos WHERE active AND cardinality(finish) >= 4 ORDER BY id');
  return rows;
}

/** The race of a round, made once. null while the library is too small. */
export async function getRace(round) {
  const read = async () => (await pool.query('SELECT * FROM greyhound_races WHERE round = $1', [round])).rows[0] || null;
  const have = await read();
  if (have) return have;
  const videos = await activeVideos();
  if (!eng.libraryReady(videos)) return null;
  const { rows } = await pool.query('SELECT picked FROM greyhound_races WHERE picked IS NOT NULL ORDER BY round DESC LIMIT 60');
  const race = eng.buildRace(eng.freshVideos(videos, rows.map((r) => Number(r.picked.id))), () => randomInt(1e9) / 1e9);
  await pool.query('INSERT INTO greyhound_races (round, pool, chances, created_at) VALUES ($1,$2,$3,$4) ON CONFLICT (round) DO NOTHING',
    [round, JSON.stringify(race.pool), JSON.stringify(race.chances), Date.now()]);
  return read();
}

/** Draws the video of a race, once, and only after betting has closed. The row lock keeps it apart from bets still being written. */
export async function drawRace(round) {
  if (!eng.drawAllowed(round)) return null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT pool, picked FROM greyhound_races WHERE round = $1 FOR UPDATE', [round]);
    let picked = rows[0]?.picked || null;
    if (rows[0] && !picked) {
      const { w: _w, ...v } = eng.pickVideo(rows[0].pool, (n) => randomInt(n));
      picked = v;
      await client.query('UPDATE greyhound_races SET picked = $2, pool = NULL WHERE round = $1', [round, JSON.stringify(v)]);
    }
    await client.query('COMMIT');
    return picked;
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
}

/** Stake and bet are written together. bets: { key: amount }, odds: the ones the player saw. */
export async function placeBets({ userId, round, bets, odds, total, currency = 'ALL' }) {
  const client = await pool.connect(); const col = walletColumn(currency); // 'balance' or 'balance_eur', nothing else
  const stop = async (error) => { await client.query('ROLLBACK'); return { error }; };
  try {
    await client.query('BEGIN');
    const { rows: race } = await client.query('SELECT picked FROM greyhound_races WHERE round = $1 FOR SHARE', [round]);
    if (!race[0] || race[0].picked || !eng.bettingOpen(round)) return await stop('CLOSED');
    const { rows } = await client.query(`SELECT ${col} AS balance FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    if (!rows[0] || Number(rows[0].balance) < total) return await stop('BALANCE');
    const { rows: after } = await client.query(`UPDATE users SET ${col} = ${col} - $1 WHERE id = $2 RETURNING balance, balance_eur`, [total, userId]);
    const id = randomUUID();
    await client.query("INSERT INTO casino_rounds (id, user_id, game, currency, stake, status, state, created_at) VALUES ($1,$2,$3,$4,$5,'PLAYING',$6,$7)",
      [id, userId, GAME, currency, total, JSON.stringify({ round, bets, odds }), Date.now()]);
    await client.query('COMMIT');
    return { id, balance: Number(after[0].balance), balanceEur: Number(after[0].balance_eur) };
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
}

export const payoutOf = (st, finish) => Math.round(Object.entries(st.bets).reduce((a, [k, v]) => a + (eng.wins(k, finish) ? Math.round(v * st.odds[k] * 100) : 0), 0)) / 100;

/** Pays the bets of the races that are over on screen. Ticket and wallet change in one transaction, so a ticket is paid once. */
export async function settle(userId = null) {
  const { rows } = await pool.query(`SELECT id, user_id, currency, state FROM casino_rounds WHERE game = 'greyhounds' AND status = 'PLAYING'${userId ? ' AND user_id = $1' : ''} ORDER BY created_at LIMIT 500`, userId ? [userId] : []);
  const drawn = new Map(); let done = 0;
  for (const row of rows) {
    const st = JSON.parse(row.state);
    if (Date.now() < eng.startOf(st.round)) continue;
    if (!drawn.has(st.round)) drawn.set(st.round, await drawRace(st.round));
    const picked = drawn.get(st.round);
    if (!picked || Date.now() < eng.finishedAt(st.round, picked)) continue;
    const payout = payoutOf(st, picked.o);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const upd = await client.query("UPDATE casino_rounds SET status='FINISHED', payout=$1, result=$2, resolved_at=$3 WHERE id=$4 AND status='PLAYING'",
        [payout, JSON.stringify({ round: st.round, order: picked.o }), Date.now(), row.id]);
      if (upd.rowCount && payout > 0) { const col = walletColumn(row.currency); await client.query(`UPDATE users SET ${col} = ${col} + $1 WHERE id = $2`, [payout, row.user_id]); }
      await client.query('COMMIT'); done += upd.rowCount;
    } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  }
  return done;
}

/** Length of an MP4 from its movie header (moov/mvhd), in ms; 0 when it cannot be read. Only the box heads are read, not the film. */
export function mp4Length(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const find = (from, to, want) => {
      let at = from; const h = Buffer.alloc(16);
      while (at + 8 <= to) {
        fs.readSync(fd, h, 0, 16, at);
        let len = h.readUInt32BE(0); let head = 8; const type = h.toString('latin1', 4, 8);
        if (len === 1) { len = Number(h.readBigUInt64BE(8)); head = 16; } else if (len === 0) len = to - at;
        if (len < head) return null;
        if (type === want) return [at + head, Math.min(at + len, to)];
        at += len;
      }
      return null;
    };
    const moov = find(0, size, 'moov'); const mvhd = moov && find(moov[0], moov[1], 'mvhd');
    if (!mvhd) return 0;
    const b = Buffer.alloc(32); fs.readSync(fd, b, 0, 32, mvhd[0]);
    const [scale, dur] = b[0] === 1 ? [b.readUInt32BE(20), Number(b.readBigUInt64BE(24))] : [b.readUInt32BE(12), b.readUInt32BE(16)];
    return scale ? Math.round((dur / scale) * 1000) : 0;
  } catch { return 0; } finally { fs.closeSync(fd); }
}
export const looksLikeMp4 = (file) => { const b = Buffer.alloc(12); const fd = fs.openSync(file, 'r'); try { fs.readSync(fd, b, 0, 12, 0); } finally { fs.closeSync(fd); } return b.toString('latin1', 4, 8) === 'ftyp'; };
