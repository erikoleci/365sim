// HZURA GAME: the section of the casino whose games come from HZURA (/api/casino/hzura). Same shape as AG GAME; the wallet is EUR only.
import express from 'express';
import pool from '../db.js';
import { requireAuth } from './auth.js';
import { isSuperAdmin } from '../roles.js';
import { getCasinoAccess, canOpenCasino, CASINO_MODES } from '../casinoAccess.js';
import { accountCurrencyOf, allowsCurrency, accountCurrencyError, readWallet } from '../ledger.js';
import { logAudit } from '../auditLog.js';
import { playerIdFor } from '../extcasino/wallet.js';
import { hzuraConfig, gameHostAllowed, PROVIDER, WALLET_CURRENCY } from '../extcasino/hzura/config.js';
import { launchGame, HzuraError } from '../extcasino/hzura/client.js';
import { syncCatalog } from '../extcasino/hzura/catalog.js';
import { getHzuraAccess, setHzuraAccess } from '../extcasino/hzura/access.js';

const PAGE = 48;
const router = express.Router();
router.use(requireAuth);
const canSee = async (role) => canOpenCasino(await getCasinoAccess(), role) && canOpenCasino(await getHzuraAccess(), role);
const superOnly = (req, res, next) => (isSuperAdmin(req.user.role) ? next() : res.status(403).json({ error: 'Super admin only' }));
const hasLive = async () => (await pool.query('SELECT 1 FROM ext_casino_games WHERE provider = $1 AND active LIMIT 1', [PROVIDER])).rowCount > 0;

// Asked by every casino visit: tells whether to draw the section at all.
router.get('/status', async (req, res) => {
  const cfg = hzuraConfig();
  if (!(await canSee(req.user.role)) || !(await hasLive())) return res.json({ visible: false, canLaunch: false, preview: false, currencies: [] });
  return res.json({ visible: cfg.canLaunch || isSuperAdmin(req.user.role), canLaunch: cfg.canLaunch, preview: false, currencies: [WALLET_CURRENCY] });
});

// ---- Super admin ----
function sendError(res, e) {
  if (!(e instanceof HzuraError)) throw e;
  return res.status(e.kind === 'CONFIG' ? 409 : 502).json({ error: e.message, code: `HZURA_${e.kind}`, hzCode: e.hzCode });
}
router.get('/admin/status', superOnly, async (req, res) => {
  const cfg = hzuraConfig();
  const { rows: cat } = await pool.query('SELECT COUNT(*) FILTER (WHERE active)::int AS games, COUNT(DISTINCT vendor_code) FILTER (WHERE active)::int AS vendors, MAX(synced_at) AS synced_at FROM ext_casino_games WHERE provider = $1', [PROVIDER]);
  const { rows: tx } = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE status = 'APPLIED')::int AS applied, COUNT(*) FILTER (WHERE status = 'REJECTED')::int AS rejected,
            COALESCE(SUM(debit),0) AS debit, COALESCE(SUM(credit),0) AS credit FROM ext_casino_transactions WHERE provider = $1`, [PROVIDER]);
  res.json({
    access: await getHzuraAccess(), casinoAccess: await getCasinoAccess(), enabled: cfg.enabled, ready: cfg.ready, canSync: cfg.canSync, canLaunch: cfg.canLaunch,
    missing: cfg.missing, missingLaunch: cfg.missingLaunch, baseUrl: cfg.baseUrl, games: cat[0].games, vendors: cat[0].vendors, syncedAt: cat[0].synced_at ? Number(cat[0].synced_at) : null,
    totals: { applied: tx[0].applied, rejected: tx[0].rejected, debit: Number(tx[0].debit), credit: Number(tx[0].credit) },
  });
});
router.put('/admin/access', superOnly, async (req, res) => {
  const { mode } = req.body || {};
  if (!CASINO_MODES.includes(mode)) return res.status(400).json({ error: 'mode must be off, super or all' });
  await setHzuraAccess(mode);
  await logAudit(req.user, 'SETTING_HZURA_ACCESS', null, { mode });
  return res.json({ access: mode });
});
let syncing = false;
router.post('/admin/sync', superOnly, async (req, res) => {
  if (syncing) return res.status(409).json({ error: 'A sync is already running' });
  syncing = true;
  try {
    const r = await syncCatalog();
    await logAudit(req.user, 'HZURA_SYNC', null, r);
    return res.json(r);
  } catch (e) { return sendError(res, e); } finally { syncing = false; }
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

// ---- Players ----
router.use(async (req, res, next) => ((await canSee(req.user.role)) ? next() : res.status(403).json({ error: 'Casino is not available' })));

const card = (r) => ({ code: r.game_code, name: r.name, vendor: r.vendor_code, vendorName: r.vendor_name, category: r.category, image: r.image_url });
const CARD_SQL = `SELECT g.game_code, g.name, g.vendor_code, v.name AS vendor_name, g.category, g.image_url
  FROM ext_casino_games g LEFT JOIN ext_casino_vendors v ON v.provider = g.provider AND v.code = g.vendor_code`;

router.get('/lobby', async (req, res) => {
  const [vendors, cats, recent, favs] = await Promise.all([
    pool.query(`SELECT v.code, v.name, v.logo_url, COUNT(*)::int AS games FROM ext_casino_vendors v JOIN ext_casino_games g ON g.provider = v.provider AND g.vendor_code = v.code AND g.active
                WHERE v.provider = $1 GROUP BY v.code, v.name, v.logo_url, v.position ORDER BY COUNT(*) DESC, v.name LIMIT 60`, [PROVIDER]),
    pool.query('SELECT category AS name, COUNT(*)::int AS games FROM ext_casino_games WHERE provider = $1 AND active AND category IS NOT NULL GROUP BY category ORDER BY COUNT(*) DESC, category', [PROVIDER]),
    pool.query(`${CARD_SQL} JOIN (SELECT game_code, MAX(created_at) AS at FROM ext_casino_sessions WHERE provider = $1 AND user_id = $2 AND status = 'CREATED' GROUP BY game_code) s ON s.game_code = g.game_code
                WHERE g.provider = $1 AND g.active ORDER BY s.at DESC LIMIT 12`, [PROVIDER, req.user.id]),
    pool.query(`${CARD_SQL} JOIN ext_casino_favorites f ON f.provider = g.provider AND f.game_code = g.game_code AND f.user_id = $2 WHERE g.provider = $1 AND g.active ORDER BY f.created_at DESC`, [PROVIDER, req.user.id]),
  ]);
  const total = (await pool.query('SELECT COUNT(*)::int AS n FROM ext_casino_games WHERE provider = $1 AND active', [PROVIDER])).rows[0].n;
  return res.json({ providers: vendors.rows.map((v) => ({ code: v.code, name: v.name, logo: v.logo_url, games: v.games })), categories: cats.rows, recent: recent.rows.map(card), favorites: favs.rows.map(card), total });
});

router.get('/games', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 60);
  const vendor = String(req.query.provider || '').slice(0, 200) || null;
  const category = String(req.query.category || '').slice(0, 200) || null;
  const page = Math.min(Math.max(Math.trunc(Number(req.query.page)) || 1, 1), 1000);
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
  const cfg = hzuraConfig();
  if (!cfg.canLaunch) return res.status(409).json({ error: 'Lojërat e HZURA ende nuk janë aktivizuar', code: 'HZURA_CONFIG' });
  const { code, terminal } = req.body || {};
  const acct = await accountCurrencyOf(req.user.id);
  if (!allowsCurrency(acct, WALLET_CURRENCY)) return res.status(400).json({ error: accountCurrencyError(acct) });
  const { rows } = await pool.query('SELECT name FROM ext_casino_games WHERE provider = $1 AND game_code = $2 AND active', [PROVIDER, String(code || '')]);
  if (!rows[0]) return res.status(404).json({ error: 'Game not found' });
  if (launching.has(req.user.id)) return res.status(429).json({ error: 'Një moment…' });
  launching.add(req.user.id);
  const save = (status, err) => pool.query('INSERT INTO ext_casino_sessions (provider, user_id, game_code, currency, trace_id, status, error_code, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [PROVIDER, req.user.id, code, WALLET_CURRENCY, '', status, err, Date.now()]);
  try {
    const playerId = await playerIdFor(PROVIDER, req.user.id);
    const json = await launchGame(String(code), { playerId, currency: WALLET_CURRENCY, device: terminal === 'PC' ? 'desktop' : 'mobile' }, { cfg });
    let url = null;
    try { url = new URL(json.url); } catch { /* refused below */ }
    if (!url || url.protocol !== 'https:' || url.username || !gameHostAllowed(cfg, url.hostname)) {
      throw new HzuraError('BAD_RESPONSE', `Game URL refused: host ${url?.hostname || 'missing'} is not in HZURA_GAME_HOSTS`);
    }
    await save('CREATED', null);
    return res.json({ url: url.href, name: rows[0].name, expireTime: null });
  } catch (e) {
    if (!(e instanceof HzuraError)) throw e;
    await save('FAILED', e.hzCode || e.kind);
    console.error(`[hzura] launch failed: ${e.kind} ${e.hzCode || ''} ${e.message}`);
    const offline = e.hzCode === 'game_not_available' || e.hzCode === 'game_not_found';
    return res.status(502).json({ error: offline ? 'Kjo lojë nuk është në dispozicion tani' : 'Loja nuk u hap. Provo përsëri pas pak.', code: `HZURA_${e.kind}` });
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
