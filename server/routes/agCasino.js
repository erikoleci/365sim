import express from 'express';
import { createRequire } from 'module';
import pool from '../db.js';
import { requireAuth } from './auth.js';
import { isSuperAdmin } from '../roles.js';
import { getCasinoAccess, canOpenCasino, CASINO_MODES } from '../casinoAccess.js';
import { accountCurrencyOf, allowsCurrency, accountCurrencyError, readWallet } from '../ledger.js';
import { logAudit } from '../auditLog.js';
import { playerIdFor } from '../extcasino/wallet.js';
import { agConfig, gameHostAllowed, PATHS, PROVIDER } from '../extcasino/ag/config.js';
import { agPost, createGameUrl, queryGameRecords, AgError } from '../extcasino/ag/client.js';
import { syncCatalog } from '../extcasino/ag/catalog.js';
import { getAgAccess, setAgAccess } from '../extcasino/ag/access.js';

const PUBLIC_CATALOG = createRequire(import.meta.url)('../extcasino/ag/publicCatalog.json');
const COVERAGE = createRequire(import.meta.url)('../extcasino/ag/publicCoverage.json').entries;
const PAGE = 48;
const router = express.Router();
router.use(requireAuth);

const canSee = async (role) => canOpenCasino(await getCasinoAccess(), role) && canOpenCasino(await getAgAccess(), role);

// Asked by every casino visit: tells whether to draw the section at all.
router.get('/status', async (req, res) => {
  const cfg = agConfig();
  const visible = await canSee(req.user.role);
  if (!visible) return res.json({ visible: false, canLaunch: false, preview: false, currencies: [] });
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM ext_casino_games WHERE provider = $1 AND active', [PROVIDER]);
  const live = rows[0].n > 0;
  // Players only ever see games that can be opened. The super admin also sees AG's public list, marked as a preview.
  const preview = !live && isSuperAdmin(req.user.role);
  return res.json({ visible: live ? cfg.canLaunch || isSuperAdmin(req.user.role) : preview, canLaunch: live && cfg.canLaunch, preview, catalogDate: preview ? PUBLIC_CATALOG.catalogDate : null, environment: cfg.environment, currencies: Object.keys(cfg.contract.currencies) });
});

const superOnly = (req, res, next) => (isSuperAdmin(req.user.role) ? next() : res.status(403).json({ error: 'Super admin only' }));

// ---- Super admin ----
router.get('/admin/status', superOnly, async (req, res) => {
  const cfg = agConfig();
  const { rows: cat } = await pool.query('SELECT COUNT(*) FILTER (WHERE active)::int AS games, COUNT(DISTINCT vendor_code) FILTER (WHERE active)::int AS vendors, MAX(synced_at) AS synced_at FROM ext_casino_games WHERE provider = $1', [PROVIDER]);
  const { rows: tx } = await pool.query(
    `SELECT currency, COUNT(*) FILTER (WHERE status = 'APPLIED')::int AS applied, COUNT(*) FILTER (WHERE status = 'REJECTED')::int AS rejected,
            COALESCE(SUM(debit),0) AS debit, COALESCE(SUM(credit),0) AS credit FROM ext_casino_transactions WHERE provider = $1 GROUP BY currency ORDER BY currency`, [PROVIDER]);
  res.json({
    access: await getAgAccess(), casinoAccess: await getCasinoAccess(), environment: cfg.environment, enabled: cfg.enabled, ready: cfg.ready, canSync: cfg.canSync, canLaunch: cfg.canLaunch,
    missing: cfg.missing, missingCatalog: cfg.missingCatalog, missingLaunch: cfg.missingLaunch, callbacks: cfg.contract.callbacks, currencies: cfg.contract.currencies,
    games: cat[0].games, vendors: cat[0].vendors, syncedAt: cat[0].synced_at ? Number(cat[0].synced_at) : null,
    publicCatalog: { date: PUBLIC_CATALOG.catalogDate, providers: PUBLIC_CATALOG.providers.length, games: PUBLIC_CATALOG.providers.reduce((a, p) => a + p.games.length, 0) },
    // Codes AG publishes for our two wallets, and configured ones that are not on its list (a warning: AG has the last word).
    coverage: { total: COVERAGE.length, ALL: COVERAGE.filter((c) => c.code.endsWith('_ALL')), EUR: COVERAGE.filter((c) => c.code.endsWith('_EUR')) },
    unlistedCurrencies: Object.values(cfg.contract.currencies).filter((c) => !COVERAGE.some((x) => x.code === c)),
    totals: tx.map((r) => ({ ...r, debit: Number(r.debit), credit: Number(r.credit) })),
  });
});
router.put('/admin/access', superOnly, async (req, res) => {
  const { mode } = req.body || {};
  if (!CASINO_MODES.includes(mode)) return res.status(400).json({ error: 'mode must be off, super or all' });
  await setAgAccess(mode);
  await logAudit(req.user, 'SETTING_AG_ACCESS', null, { mode });
  return res.json({ access: mode });
});

function sendAgError(res, e) {
  if (!(e instanceof AgError)) throw e;
  const status = e.kind === 'CONFIG' ? 409 : 502;
  return res.status(status).json({ error: e.message, code: `AG_${e.kind}`, agCode: e.agCode, traceId: e.traceId });
}
let syncing = false;
router.post('/admin/sync', superOnly, async (req, res) => {
  if (syncing) return res.status(409).json({ error: 'A sync is already running' });
  syncing = true;
  try {
    const r = await syncCatalog();
    await logAudit(req.user, 'AG_SYNC', null, r);
    return res.json(r);
  } catch (e) { return sendAgError(res, e); } finally { syncing = false; }
});
// Read-only calls with a hand-typed body: shows AG's real answer, so AG_CONTRACT is filled in from facts instead of guesses.
const PROBES = { providers: PATHS.providers, categories: PATHS.categories, games: PATHS.games };
router.post('/admin/probe', superOnly, async (req, res) => {
  const { endpoint, body } = req.body || {};
  if (!Object.hasOwn(PROBES, String(endpoint))) return res.status(400).json({ error: `endpoint must be one of ${Object.keys(PROBES).join(', ')}` });
  if (body !== undefined && (!body || typeof body !== 'object' || Array.isArray(body))) return res.status(400).json({ error: 'body must be a JSON object' });
  try {
    const { traceId, json } = await agPost(PROBES[endpoint], body || {});
    const text = JSON.stringify(json, null, 2);
    return res.json({ traceId, answer: text.slice(0, 20000), truncated: text.length > 20000 });
  } catch (e) { return sendAgError(res, e); }
});
router.get('/admin/transactions', superOnly, async (req, res) => {
  const before = Number(req.query.before) > 0 ? Number(req.query.before) : null;
  const { rows } = await pool.query(
    `SELECT t.id, t.action, t.transaction_id, t.bet_id, t.round_id, COALESCE(g.name, t.game_code) AS game, u.username, t.currency, t.debit, t.credit, t.balance_before, t.balance_after, t.status, t.reject_reason, t.created_at
       FROM ext_casino_transactions t JOIN users u ON u.id = t.user_id LEFT JOIN ext_casino_games g ON g.provider = t.provider AND g.game_code = t.game_code
      WHERE t.provider = $1 AND ($2::bigint IS NULL OR t.id < $2) ORDER BY t.id DESC LIMIT 50`, [PROVIDER, before]);
  res.json({ rows: rows.map((r) => ({ ...r, id: Number(r.id), created_at: Number(r.created_at) })) });
});
router.get('/admin/callback-log', superOnly, async (req, res) => {
  const { rows } = await pool.query('SELECT id, endpoint, trace_id, transaction_id, code, detail, duration_ms, created_at FROM ext_casino_callback_log WHERE provider = $1 ORDER BY id DESC LIMIT 50', [PROVIDER]);
  res.json({ rows: rows.map((r) => ({ ...r, id: Number(r.id), created_at: Number(r.created_at) })) });
});
// Reconciliation: AG's own records next to our bets, matched by round. What does not match is listed, nothing is corrected.
router.get('/admin/reconcile', superOnly, async (req, res) => {
  const to = Number(req.query.to) || Date.now(); const from = Number(req.query.from) || to - 24 * 3600 * 1000;
  if (!(from < to) || to - from > 31 * 24 * 3600 * 1000) return res.status(400).json({ error: 'Choose a range of up to 31 days' });
  try {
    const theirs = [];
    let complete = false;
    for (let page = 1; page <= 200; page += 1) {
      const { json } = await queryGameRecords({ startTime: new Date(from).toISOString(), endTime: new Date(to).toISOString(), pageNum: page, pageSize: 50 });
      const items = json.data?.gameRecordList;
      if (!Array.isArray(items)) throw new AgError('BAD_RESPONSE', 'game/record: no gameRecordList');
      theirs.push(...items);
      if (items.length < 50) { complete = true; break; }
    }
    const { rows } = await pool.query(
      `SELECT round_id, SUM(staked) AS bet, SUM(paid) AS win FROM ext_casino_bets WHERE provider = $1 AND status <> 'CANCELLED' AND created_at >= $2 AND created_at <= $3 GROUP BY round_id`, [PROVIDER, from, to]);
    const cents = (n) => Math.round(Number(n) * 100);
    const sum = new Map();
    for (const r of theirs) { const k = String(r.roundId); const o = sum.get(k) || { bet: 0, win: 0 }; o.bet += cents(r.betAmount); o.win += cents(r.winAmount); sum.set(k, o); }
    const ours = new Map(rows.map((r) => [String(r.round_id), { bet: cents(r.bet), win: cents(r.win) }]));
    const diff = [];
    for (const k of new Set([...sum.keys(), ...ours.keys()])) {
      const a = sum.get(k); const o = ours.get(k);
      if (!a || !o || a.bet !== o.bet || a.win !== o.win) diff.push({ roundId: k, ag: a ? { bet: a.bet / 100, win: a.win / 100 } : null, site: o ? { bet: o.bet / 100, win: o.win / 100 } : null });
    }
    return res.json({ complete, agRecords: theirs.length, siteRounds: ours.size, differences: diff.length, rows: diff.slice(0, 200) });
  } catch (e) { return sendAgError(res, e); }
});

// ---- Players ----
router.use(async (req, res, next) => ((await canSee(req.user.role)) ? next() : res.status(403).json({ error: 'Casino is not available' })));

const card = (r) => ({ code: r.game_code, name: r.name, vendor: r.vendor_code, vendorName: r.vendor_name, category: r.category, image: r.image_url });
const CARD_SQL = `SELECT g.game_code, g.name, g.vendor_code, v.name AS vendor_name, g.category, g.image_url
  FROM ext_casino_games g LEFT JOIN ext_casino_vendors v ON v.provider = g.provider AND v.code = g.vendor_code`;
const hasLive = async () => (await pool.query('SELECT 1 FROM ext_casino_games WHERE provider = $1 AND active LIMIT 1', [PROVIDER])).rowCount > 0;

router.get('/lobby', async (req, res) => {
  if (!(await hasLive())) {
    if (!isSuperAdmin(req.user.role)) return res.json({ providers: [], categories: [], recent: [], favorites: [], total: 0 });
    return res.json({ providers: PUBLIC_CATALOG.providers.map((p) => ({ code: p.name, name: p.name, logo: null, games: p.games.length })), categories: [], recent: [], favorites: [], total: PUBLIC_CATALOG.providers.reduce((a, p) => a + p.games.length, 0) });
  }
  const [vendors, cats, recent, favs] = await Promise.all([
    pool.query(`SELECT v.code, v.name, v.logo_url, COUNT(*)::int AS games FROM ext_casino_vendors v JOIN ext_casino_games g ON g.provider = v.provider AND g.vendor_code = v.code AND g.active
                WHERE v.provider = $1 GROUP BY v.code, v.name, v.logo_url, v.position ORDER BY v.position`, [PROVIDER]),
    pool.query('SELECT category AS name, COUNT(*)::int AS games FROM ext_casino_games WHERE provider = $1 AND active AND category IS NOT NULL GROUP BY category ORDER BY COUNT(*) DESC, category', [PROVIDER]),
    pool.query(`${CARD_SQL} JOIN (SELECT game_code, MAX(created_at) AS at FROM ext_casino_sessions WHERE provider = $1 AND user_id = $2 AND status = 'CREATED' GROUP BY game_code) s ON s.game_code = g.game_code
                WHERE g.provider = $1 AND g.active ORDER BY s.at DESC LIMIT 12`, [PROVIDER, req.user.id]),
    pool.query(`${CARD_SQL} JOIN ext_casino_favorites f ON f.provider = g.provider AND f.game_code = g.game_code AND f.user_id = $2 WHERE g.provider = $1 AND g.active ORDER BY f.created_at DESC`, [PROVIDER, req.user.id]),
  ]);
  return res.json({
    providers: vendors.rows.map((v) => ({ code: v.code, name: v.name, logo: v.logo_url, games: v.games })), categories: cats.rows,
    recent: recent.rows.map(card), favorites: favs.rows.map(card), total: vendors.rows.reduce((a, v) => a + v.games, 0),
  });
});

router.get('/games', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 60);
  const vendor = String(req.query.provider || '').slice(0, 200) || null;
  const category = String(req.query.category || '').slice(0, 200) || null;
  const page = Math.min(Math.max(Math.trunc(Number(req.query.page)) || 1, 1), 1000);
  if (!(await hasLive())) {
    if (!isSuperAdmin(req.user.role)) return res.json({ games: [], total: 0, page, pageSize: PAGE });
    const needle = q.toLowerCase();
    const lists = PUBLIC_CATALOG.providers.filter((p) => !vendor || p.name === vendor).map((p) => p.games.map(([name, zh], i) => ({ zh, code: `${p.name}:${i}`, name, vendor: p.name, vendorName: p.name, category: null, image: null })).filter((g) => !needle || g.name.toLowerCase().includes(needle) || (g.zh || '').includes(q)).map(({ zh, ...g }) => g));
    const all = [];
    for (let i = 0; lists.some((l) => i < l.length); i += 1) for (const l of lists) if (i < l.length) all.push(l[i]); // one of each provider in turn
    return res.json({ games: all.slice((page - 1) * PAGE, page * PAGE), total: all.length, page, pageSize: PAGE });
  }
  const like = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null;
  const where = 'g.provider = $1 AND g.active AND ($2::text IS NULL OR g.vendor_code = $2) AND ($3::text IS NULL OR g.category = $3) AND ($4::text IS NULL OR g.name ILIKE $4)';
  const args = [PROVIDER, vendor, category, like];
  const [{ rows }, { rows: n }] = await Promise.all([
    pool.query(`${CARD_SQL} WHERE ${where} ORDER BY g.position LIMIT ${PAGE} OFFSET $5`, [...args, (page - 1) * PAGE]),
    pool.query(`SELECT COUNT(*)::int AS n FROM ext_casino_games g WHERE ${where}`, args),
  ]);
  return res.json({ games: rows.map(card), total: n[0].n, page, pageSize: PAGE });
});

router.post('/favorites/toggle', async (req, res) => {
  const code = String(req.body?.code || '');
  const { rowCount } = await pool.query('SELECT 1 FROM ext_casino_games WHERE provider = $1 AND game_code = $2', [PROVIDER, code]);
  if (!rowCount) return res.status(404).json({ error: 'Game not found' });
  const del = await pool.query('DELETE FROM ext_casino_favorites WHERE provider = $1 AND user_id = $2 AND game_code = $3', [PROVIDER, req.user.id, code]);
  if (!del.rowCount) await pool.query('INSERT INTO ext_casino_favorites (provider, user_id, game_code, created_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [PROVIDER, req.user.id, code, Date.now()]);
  return res.json({ favorited: !del.rowCount });
});

const launching = new Set(); // one launch at a time per player (double taps)
router.post('/launch', async (req, res) => {
  const cfg = agConfig();
  if (!cfg.canLaunch) return res.status(409).json({ error: 'Lojërat e ofruesit ende nuk janë aktivizuar', code: 'AG_CONFIG' });
  const { code, currency, terminal } = req.body || {};
  const wallet = currency === 'EUR' ? 'EUR' : 'ALL';
  const acct = await accountCurrencyOf(req.user.id);
  if (!allowsCurrency(acct, wallet)) return res.status(400).json({ error: accountCurrencyError(acct) });
  const currencyCode = cfg.contract.currencies[wallet];
  if (!currencyCode) return res.status(400).json({ error: 'Kjo monedhë nuk është aktive për këto lojëra', code: 'AG_CURRENCY' });
  const { rows } = await pool.query('SELECT name FROM ext_casino_games WHERE provider = $1 AND game_code = $2 AND active', [PROVIDER, String(code || '')]);
  if (!rows[0]) return res.status(404).json({ error: 'Game not found' });
  if (launching.has(req.user.id)) return res.status(429).json({ error: 'Një moment…' });
  launching.add(req.user.id);
  const save = (trace, status, err) => pool.query('INSERT INTO ext_casino_sessions (provider, user_id, game_code, currency, trace_id, status, error_code, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [PROVIDER, req.user.id, code, wallet, trace || '', status, err, Date.now()]);
  try {
    const playerId = await playerIdFor(PROVIDER, req.user.id);
    const { traceId, json } = await createGameUrl({ gameCode: code, playerId, currencyCode, terminalType: terminal === 'PC' ? 'PC' : 'PHONE', ipAddress: String(req.ip).replace(/^::ffff:/, '') });
    let url = null;
    try { url = new URL(json.data?.gameUrl); } catch { /* refused below */ }
    if (!url || url.protocol !== 'https:' || url.username || !gameHostAllowed(cfg, url.hostname)) {
      throw new AgError('BAD_RESPONSE', `Game URL refused: host ${url?.hostname || 'missing'} is not in AG_GAME_HOSTS`, { traceId });
    }
    await save(traceId, 'CREATED', null);
    return res.json({ url: url.href, name: rows[0].name, expireTime: json.data.expireTime ?? null });
  } catch (e) {
    if (!(e instanceof AgError)) throw e;
    await save(e.traceId, 'FAILED', e.agCode || e.kind);
    console.error(`[ag] launch failed: ${e.kind} ${e.agCode || ''} ${e.message} trace=${e.traceId}`);
    const offline = e.agCode === 'G20003' || e.agCode === 'G20002';
    return res.status(502).json({ error: offline ? 'Kjo lojë nuk është në dispozicion tani' : 'Loja nuk u hap. Provo përsëri pas pak.', code: `AG_${e.kind}`, traceId: e.traceId });
  } finally { launching.delete(req.user.id); }
});

router.get('/balance', async (req, res) => { const w = await readWallet(req.user.id); res.json({ balance: Number(w.balance), balanceEur: Number(w.balanceEur) }); });

router.get('/transactions', async (req, res) => {
  const before = Number(req.query.before) > 0 ? Number(req.query.before) : null;
  const { rows } = await pool.query(
    `SELECT t.id, t.action, COALESCE(g.name, t.game_code) AS game, t.currency, t.debit, t.credit, t.balance_after, t.created_at
       FROM ext_casino_transactions t LEFT JOIN ext_casino_games g ON g.provider = t.provider AND g.game_code = t.game_code
      WHERE t.provider = $1 AND t.user_id = $2 AND t.status = 'APPLIED' AND ($3::bigint IS NULL OR t.id < $3) ORDER BY t.id DESC LIMIT 30`, [PROVIDER, req.user.id, before]);
  res.json({ rows: rows.map((r) => ({ ...r, id: Number(r.id), created_at: Number(r.created_at) })) });
});

export default router;
