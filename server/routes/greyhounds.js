// Greyhound races on recorded videos. Three doors: the game (a section of its own: login, its own switch and its own bet limits, whatever the casino is set to),
// the library of the super admin (/api/admin/greyhounds) and the video files (/media/greyhounds).
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import pool from '../db.js';
import { requireAuth } from './auth.js';
import { isSuperAdmin } from '../roles.js';
import { logAudit } from '../auditLog.js';
import { getProfile, saveProfile } from '../casinoProfiles.js';
import { siteOf } from '../casinoSiteRtp.js';
import { CASINO_MODES } from '../casinoAccess.js';
import { accountCurrencyError, accountCurrencyOf, allowsCurrency, normalizeCurrency } from '../ledger.js';
import * as eng from '../greyhounds/engine.js';
import * as store from '../greyhounds/store.js';
import { KNOWN_SOURCE, knownFilm } from '../greyhounds/known.js';

const MAX_BYTES = 90 * 1024 * 1024; // Cloudflare refuses more than 100 MB
const EUR_LIMITS = { min: 0.2, max: 10_000_000 }; // the same as the slots; the lek limits come from the profile of the game
const siteOfReq = (req) => siteOf({ id: req.user.id, role: req.user.role, admin_id: req.user.adminId });

// ---- the game ----
export const greyhoundGame = express.Router();
greyhoundGame.use(requireAuth, async (req, res, next) => {
  if (await store.canSee(req.user.role)) return next();
  return res.status(403).json({ error: 'This game is not available right now', code: 'GAME_DISABLED' });
});

greyhoundGame.get('/state', async (req, res) => {
  await store.settle(req.user.id);
  const now = Date.now(); const round = eng.roundNo(now);
  const race = await store.getRace(round);
  const { rows: u } = await pool.query('SELECT balance, balance_eur FROM users WHERE id = $1', [req.user.id]);
  const balance = Number(u[0]?.balance ?? 0); const balanceEur = Number(u[0]?.balance_eur ?? 0); const minBetEur = EUR_LIMITS.min;
  if (!race) {
    const v = isSuperAdmin(req.user.role) ? await store.previewVideo(round) : null;
    if (!v) return res.json({ ready: false, serverNow: now, balance, balanceEur });
    const { rtp, minBet } = await getProfile(store.GAME, siteOfReq(req)); const s = v.start_ms; const e = v.end_ms;
    return res.json({
      ready: true, preview: true, serverNow: now, round, startAt: eng.startOf(round), closeAt: eng.startOf(round) - eng.CLOSE_MS, nextAt: (round + 1) * eng.CYCLE_MS,
      betting: false, rtp, minBet, odds: eng.previewOdds(round, rtp), balance, balanceEur, minBetEur, results: [], tickets: [],
      video: eng.drawAllowed(round, now) ? { url: `/media/greyhounds/${v.file}`, from: s / 1000, to: e / 1000, cover: v.cover_top } : null,
      order: v.finish.length && now >= eng.finishedAt(round, { s, e }) ? v.finish : null,
    });
  }
  const { rtp, minBet } = await getProfile(store.GAME, siteOfReq(req));
  const picked = eng.drawAllowed(round, now) ? await store.drawRace(round) : null;
  const over = !!picked && now >= eng.finishedAt(round, picked);
  const [{ rows: last }, { rows: mine }] = await Promise.all([
    pool.query('SELECT round, picked FROM greyhound_races WHERE picked IS NOT NULL AND round < $1 ORDER BY round DESC LIMIT 12', [round]),
    pool.query('SELECT id, currency, stake, payout, status, state, result, created_at FROM casino_rounds WHERE user_id = $1 AND game = $2 ORDER BY created_at DESC LIMIT 20', [req.user.id, store.GAME]),
  ]);
  const results = last.map((r) => ({ round: Number(r.round), order: r.picked.o }));
  if (over) results.unshift({ round, order: picked.o });
  res.json({
    ready: true, serverNow: now, round, startAt: eng.startOf(round), closeAt: eng.startOf(round) - eng.CLOSE_MS, nextAt: (round + 1) * eng.CYCLE_MS,
    betting: eng.bettingOpen(round, now), rtp, minBet, odds: eng.oddsFor(race.chances, rtp), balance, balanceEur, minBetEur, results,
    // The video may load a few seconds early: betting is already closed. The result itself is sent when the video has ended.
    video: picked ? { url: `/media/greyhounds/${picked.f}`, from: picked.s / 1000, to: picked.e / 1000, cover: picked.c || 0 } : null,
    order: over ? picked.o : null,
    tickets: mine.map((r) => { const st = JSON.parse(r.state); return { id: r.id, currency: r.currency, round: st.round, bets: st.bets, odds: st.odds, stake: Number(r.stake), payout: Number(r.payout ?? 0), open: r.status === 'PLAYING', order: r.result ? JSON.parse(r.result).order : null, at: Number(r.created_at) }; }),
  });
});

greyhoundGame.post('/bet', async (req, res) => {
  const { round, bets, rtp: shown } = req.body || {};
  if (!Number.isInteger(round) || round !== eng.roundNo() || !eng.bettingOpen(round)) return res.status(400).json({ error: 'Betting is closed for this race', code: 'CLOSED' });
  const acct = await accountCurrencyOf(req.user.id);
  const currency = req.body.currency === undefined && acct === 'EUR' ? 'EUR' : normalizeCurrency(req.body.currency);
  if (!allowsCurrency(acct, currency)) return res.status(400).json({ error: accountCurrencyError(acct) });
  if (!bets || typeof bets !== 'object' || Array.isArray(bets)) return res.status(400).json({ error: 'At least one bet is required' });
  const entries = Object.entries(bets);
  if (!entries.length || entries.length > 64) return res.status(400).json({ error: 'At least one bet is required' });
  const race = await store.getRace(round);
  if (!race) return res.status(400).json({ error: 'Betting is closed for this race', code: 'CLOSED' });
  const { rtp, ...lek } = await getProfile(store.GAME, siteOfReq(req));
  const [minBet, maxBet] = currency === 'EUR' ? [EUR_LIMITS.min, EUR_LIMITS.max] : [lek.minBet, lek.maxBet];
  if (shown !== rtp) return res.status(409).json({ error: 'The odds have changed, check them again', code: 'ODDS_CHANGED' });
  const odds = eng.oddsFor(race.chances, rtp); const clean = {}; const locked = {}; let cents = 0;
  for (const [k, v] of entries) {
    if (!eng.validBetKey(k) || !odds[k]) return res.status(400).json({ error: 'This bet is not offered in this race' });
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || Math.round(v * 100) / 100 !== v) return res.status(400).json({ error: 'Invalid bet amount' });
    clean[k] = v; locked[k] = odds[k]; cents += Math.round(v * 100);
  }
  const total = cents / 100;
  if (total < minBet || total > maxBet) return res.status(400).json({ error: `Bet must be between ${minBet} and ${maxBet}` });
  const r = await store.placeBets({ userId: req.user.id, round, bets: clean, odds: locked, total, currency });
  if (r.error === 'CLOSED') return res.status(400).json({ error: 'Betting is closed for this race', code: 'CLOSED' });
  if (r.error) return res.status(400).json({ error: 'Insufficient balance' });
  res.json({ ok: true, balance: r.balance, balanceEur: r.balanceEur });
});

// ---- the library (super admin) ----
export const greyhoundAdmin = express.Router();
greyhoundAdmin.use(requireAuth, (req, res, next) => (isSuperAdmin(req.user?.role) ? next() : res.status(403).json({ error: 'Super admin access required' })));

const view = (v) => ({ id: Number(v.id), url: `/media/greyhounds/${v.file}`, title: v.title, source: v.source, finish: v.finish, startMs: v.start_ms, endMs: v.end_ms, coverTop: v.cover_top, active: v.active, known: knownFilm(v.title)?.skip ? 'skip' : knownFilm(v.title) ? 'yes' : '', size: Number(v.size_bytes) });
async function overview() {
  const { rows } = await pool.query('SELECT * FROM greyhound_videos ORDER BY active, id DESC');
  const on = rows.filter((v) => v.active);
  return { rtp: (await getProfile(store.GAME)).rtp, videos: rows.map(view), access: await store.getAccess(), ready: eng.libraryReady(on), minVideos: eng.MIN_VIDEOS, minWinners: eng.MIN_WINNERS, maxLenMs: eng.MAX_LEN_MS };
}
async function addFile(tmp, title) {
  if (!store.looksLikeMp4(tmp)) throw Object.assign(new Error('Skedari nuk është video MP4'), { status: 400 });
  const len = store.mp4Length(tmp);
  if (len < eng.MIN_LEN_MS) throw Object.assign(new Error('Video është shumë e shkurtër ose nuk lexohet'), { status: 400 });
  const file = `${randomUUID()}.mp4`; const size = fs.statSync(tmp).size;
  fs.renameSync(tmp, path.join(store.DIR, file));
  const { rows } = await pool.query('INSERT INTO greyhound_videos (file, title, end_ms, size_bytes, created_at) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [file, title, Math.min(len, eng.MAX_LEN_MS), size, Date.now()]);
  return view(rows[0]);
}

greyhoundAdmin.get('/', async (req, res) => res.json(await overview()));

greyhoundAdmin.post('/videos', async (req, res) => {
  fs.mkdirSync(store.DIR, { recursive: true });
  const tmp = path.join(store.DIR, `${randomUUID()}.part`); let n = 0;
  const limit = new Transform({ transform(c, _e, cb) { n += c.length; cb(n > MAX_BYTES ? Object.assign(new Error('Video është mbi 90 MB'), { status: 413 }) : null, c); } });
  try {
    await pipeline(req, limit, fs.createWriteStream(tmp));
    const v = await addFile(tmp, String(req.query.name || '').slice(0, 120));
    logAudit(req.user, 'GREYHOUND_VIDEO_ADD', null, { id: v.id, title: v.title }).catch(() => {});
    res.json(v);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    // the request is already read to its end (and closed) here, so ask the response whether the phone is still listening
    if (!res.headersSent && !res.destroyed) res.status(e.status || 500).json({ error: e.status ? e.message : 'Ngarkimi nuk u krye' });
  }
});

greyhoundAdmin.patch('/videos/:id', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM greyhound_videos WHERE id = $1', [Number(req.params.id) || 0]);
  if (!rows[0]) return res.status(404).json({ error: 'Video nuk u gjet' });
  const old = view(rows[0]); const b = req.body || {};
  const v = { ...old };
  for (const f of ['title', 'source']) if (typeof b[f] === 'string') v[f] = b[f].trim().slice(0, 200);
  for (const f of ['startMs', 'endMs', 'coverTop']) if (Number.isInteger(b[f])) v[f] = b[f];
  if (Array.isArray(b.finish)) v.finish = b.finish;
  if (typeof b.active === 'boolean') v.active = b.active;
  if (v.finish.length && !eng.validFinish(v.finish)) return res.status(400).json({ error: 'Shëno të paktën të parin dhe të dytin, me numra 1 deri në 8, secilin një herë' });
  const file = path.join(store.DIR, rows[0].file); const len = fs.existsSync(file) ? store.mp4Length(file) : 0;
  if (v.startMs < 0 || v.endMs > len + 50 || v.endMs - v.startMs < eng.MIN_LEN_MS || v.endMs - v.startMs > eng.MAX_LEN_MS) return res.status(400).json({ error: `Pjesa që luhet duhet të jetë ${eng.MIN_LEN_MS / 1000}-${eng.MAX_LEN_MS / 1000} sekonda, brenda videos` });
  if (v.coverTop < 0 || v.coverTop > 40) return res.status(400).json({ error: 'Shiriti i mbuluar duhet të jetë 0-40% e lartësisë' });
  if (v.active && !eng.validFinish(v.finish)) return res.status(400).json({ error: 'Shëno të parin dhe të dytin para se ta aktivizosh' });
  if (v.active && !v.source) return res.status(400).json({ error: 'Shkruaj nga kush është videoja dhe kush ta ka dhënë lejen' });
  const { rows: up } = await pool.query('UPDATE greyhound_videos SET title=$2, source=$3, finish=$4, start_ms=$5, end_ms=$6, active=$7, cover_top=$8 WHERE id=$1 RETURNING *', [old.id, v.title, v.source, v.finish, v.startMs, v.endMs, v.active, v.coverTop]);
  logAudit(req.user, 'GREYHOUND_VIDEO_SET', null, { id: old.id, before: { finish: old.finish, active: old.active }, after: { finish: v.finish, active: v.active } }).catch(() => {});
  res.json(view(up[0]));
});

// Marks every film the system recognises by its name: order, end of the race, source - and switches it on. What was marked by hand stays.
greyhoundAdmin.post('/known', async (req, res) => {
  const { rows } = await pool.query("SELECT * FROM greyhound_videos WHERE NOT active AND finish = '{}'");
  const done = []; const seen = new Set((await pool.query("SELECT title FROM greyhound_videos WHERE active")).rows.map((r) => r.title));
  for (const v of rows) {
    const k = knownFilm(v.title); const file = path.join(store.DIR, v.file);
    if (!k?.finish || seen.has(v.title) || !fs.existsSync(file)) continue;
    const end = Math.min(k.endMs, store.mp4Length(file)); if (end < eng.MIN_LEN_MS) continue;
    await pool.query('UPDATE greyhound_videos SET finish = $2, start_ms = 0, end_ms = $3, source = $4, active = true WHERE id = $1', [v.id, k.finish, end, v.source || KNOWN_SOURCE]);
    seen.add(v.title); done.push(v.title);
  }
  if (done.length) logAudit(req.user, 'GREYHOUND_VIDEO_KNOWN', null, { titles: done }).catch(() => {});
  res.json(await overview());
});

// A video that a race still running (or waiting) may show cannot be deleted: switch it off, two races later it can go.
const inUse = async (id) => {
  const { rows } = await pool.query('SELECT pool, picked FROM greyhound_races WHERE round >= $1', [eng.roundNo() - 1]);
  return rows.some((r) => Number(r.picked?.id) === id || (r.pool || []).some((v) => v.id === id));
};
greyhoundAdmin.delete('/videos/:id', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM greyhound_videos WHERE id = $1', [Number(req.params.id) || 0]);
  if (!rows[0]) return res.status(404).json({ error: 'Video nuk u gjet' });
  if (rows[0].active) return res.status(409).json({ error: 'Çaktivizoje videon para se ta fshish' });
  if (await inUse(Number(rows[0].id))) return res.status(409).json({ error: 'Video është ende në garën e tanishme. Provo pas 4 minutash' });
  await pool.query('DELETE FROM greyhound_videos WHERE id = $1', [rows[0].id]);
  fs.rmSync(path.join(store.DIR, rows[0].file), { force: true });
  logAudit(req.user, 'GREYHOUND_VIDEO_DELETE', null, { id: Number(rows[0].id), title: rows[0].title }).catch(() => {});
  res.json({ ok: true });
});

// The return to the player of Dog Race. An admin who chose an RTP for his own players keeps that one for them.
greyhoundAdmin.post('/rtp', async (req, res) => {
  const rtp = req.body?.rtp;
  if (typeof rtp !== 'number' || !Number.isFinite(rtp) || rtp < 0.3 || rtp > 0.95) return res.status(400).json({ error: 'Kthimi duhet të jetë nga 30% deri në 95%' });
  const { before, after } = await saveProfile(store.GAME, { rtp });
  logAudit(req.user, 'GREYHOUND_RTP', null, { before: before.rtp, after: after.rtp }).catch(() => {});
  res.json(await overview());
});

greyhoundAdmin.post('/access', async (req, res) => {
  const mode = req.body?.mode;
  if (!CASINO_MODES.includes(mode)) return res.status(400).json({ error: 'Zgjedhje e panjohur' });
  if (mode === 'all' && !(await overview()).ready) return res.status(400).json({ error: `Duhen të paktën ${eng.MIN_VIDEOS} video aktive me ${eng.MIN_WINNERS} fitues të ndryshëm` });
  await store.setAccess(mode);
  logAudit(req.user, 'GREYHOUND_ACCESS', null, { mode }).catch(() => {});
  res.json(await overview());
});

// ---- the files ----
// A <video> tag cannot send the login token; the names are random and a player only learns one after betting has closed.
export const greyhoundMedia = express.Router();
greyhoundMedia.get('/:file', (req, res) => {
  if (!store.FILE_RE.test(req.params.file)) return res.status(404).end();
  return res.sendFile(req.params.file, { root: store.DIR, maxAge: '30d', immutable: true }, (err) => { if (err && !res.headersSent) res.status(404).end(); });
});
