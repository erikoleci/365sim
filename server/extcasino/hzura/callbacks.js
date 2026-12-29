// Seamless wallet of HZURA GAME: HZURA POSTs every BALANCE / DEBIT / CREDIT / ROLLBACK to ONE address, https://<site>/api/hzura-wallet.
// Signed: X-Hzura-Signature = hex HMAC-SHA256 of `${X-Hzura-Timestamp}.${raw body}`. Money moves only through ../wallet.js (one locked transaction,
// every transaction_id applied once). Documented rules kept here: only DEBIT may be refused; CREDIT and ROLLBACK are applied even after the
// session ended or the player was blocked; answer within 3.5 s; balance is never negative.
import express from 'express';
import rateLimit from 'express-rate-limit';
import defaultPool from '../../db.js';
import { hzuraConfig, PROVIDER, WALLET_CURRENCY } from './config.js';
import { sign, signatureMatches } from './sign.js';
import { applyBet, applySettle, applyCancel, readBalance, userByPlayerId, WalletError } from '../wallet.js';
import { getHzuraAccess } from './access.js';
import { canOpenCasino, getCasinoAccess } from '../../casinoAccess.js';

class Refuse extends Error { constructor(status, error, detail) { super(detail || error); this.status = status; this.error = error; } }

const str = (b, k, max = 128) => {
  const v = b[k];
  if (typeof v !== 'string' || !v || v.length > max) throw new Refuse(400, 'invalid_request', `field ${k}`);
  return v;
};
// "10.50" -> "10.5", "10.00" -> "10": a numeric string without extra zeros.
const plain = (s) => (String(s).includes('.') ? String(s).replace(/0+$/, '').replace(/\.$/, '') : String(s));

function checkRequest(req, cfg) {
  if (cfg.callbackIps.length && !cfg.callbackIps.includes(String(req.ip).replace(/^::ffff:/, ''))) throw new Refuse(403, 'invalid_request', 'ip not allowed');
  const timestamp = req.get('X-Hzura-Timestamp');
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!timestamp || !/^\d{10}$/.test(timestamp)) throw new Refuse(401, 'invalid_request', 'timestamp');
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > cfg.maxSkewSec) throw new Refuse(401, 'invalid_request', 'timestamp outside the window');
  if (!signatureMatches(req.get('X-Hzura-Signature'), sign(cfg.signingSecret, timestamp, body))) throw new Refuse(401, 'invalid_request', 'signature');
  let json;
  try { json = JSON.parse(body.toString('utf8')); } catch { json = null; }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Refuse(400, 'invalid_request', 'body is not a JSON object');
  return json;
}

async function playerOf(b, pool) {
  const user = await userByPlayerId(PROVIDER, str(b, 'player_id', 64), pool);
  if (!user) throw new Refuse(404, 'player_not_found');
  if (str(b, 'currency', 8).toUpperCase() !== WALLET_CURRENCY) throw new Refuse(400, 'invalid_request', 'unsupported currency');
  return user;
}
const amountOf = (b) => str(b, 'amount', 21);

async function txBetId(action, transactionId, pool) {
  const { rows } = await pool.query('SELECT bet_id FROM ext_casino_transactions WHERE provider = $1 AND action = $2 AND transaction_id = $3', [PROVIDER, action, transactionId]);
  return rows[0]?.bet_id || null;
}
async function betExists(betId, pool) {
  return (await pool.query('SELECT 1 FROM ext_casino_bets WHERE provider = $1 AND bet_id = $2', [PROVIDER, betId])).rowCount > 0;
}
// The super admin's switches also stop NEW stakes of sessions that are already open. Credits and rollbacks always go through.
async function assertOpenUnlessSeen(transactionId, user, pool) {
  if (await txBetId('bet', transactionId, pool)) return;
  if (!canOpenCasino(await getCasinoAccess(), user.role) || !canOpenCasino(await getHzuraAccess(), user.role)) throw new WalletError('PLAYER_BLOCKED', 'casino closed');
}
const base = (b, user, transactionId, betId) => ({
  provider: PROVIDER, traceId: null, transactionId, betId, roundId: typeof b.round_id === 'string' ? b.round_id.slice(0, 128) : null,
  gameCode: typeof b.game_id === 'string' ? b.game_id.slice(0, 128) : null, userId: user.id, currency: WALLET_CURRENCY,
});

const HANDLERS = {
  async BALANCE(b, pool) {
    const user = await playerOf(b, pool);
    return { balance: plain(await readBalance(user.id, WALLET_CURRENCY, pool)) };
  },
  async DEBIT(b, pool) {
    const user = await playerOf(b, pool);
    const transactionId = str(b, 'transaction_id');
    const round = str(b, 'round_id');
    await assertOpenUnlessSeen(transactionId, user, pool);
    // The first stake of a round is the bet of that round; a second stake in the same round is a bet of its own. A retry keeps its first bet id.
    let betId = await txBetId('bet', transactionId, pool);
    if (!betId) betId = (await betExists(round, pool)) ? `${round}#${transactionId}` : round;
    const r = await applyBet({ ...base(b, user, transactionId, betId), betAmount: amountOf(b) }, pool);
    return { balance: plain(r.balance), transaction_id: transactionId };
  },
  async CREDIT(b, pool) {
    const user = await playerOf(b, pool);
    const transactionId = str(b, 'transaction_id');
    const round = str(b, 'round_id');
    const betId = (await txBetId('settle', transactionId, pool)) || round;
    const exists = await betExists(betId, pool);
    // A win of a stake taken before is added to that bet; a win with no stake (free round, reward) is a bet of its own with a zero stake.
    const r = await applySettle({
      ...base(b, user, transactionId, betId), type: exists ? 'win' : 'bet_win', betAmount: '0.00', winAmount: amountOf(b), isEnd: b.round_completed !== false,
    }, pool);
    return { balance: plain(r.balance), transaction_id: transactionId };
  },
  async ROLLBACK(b, pool) {
    const user = await playerOf(b, pool);
    const transactionId = str(b, 'transaction_id');
    const ref = str(b, 'reference_transaction_id');
    // Rolls back the stake of the referenced DEBIT. A rollback that arrives before its DEBIT is remembered, so the late DEBIT is refused.
    const betId = (await txBetId('bet', ref, pool)) || (typeof b.round_id === 'string' && b.round_id ? b.round_id.slice(0, 128) : `rb:${ref}`);
    try {
      const r = await applyCancel(base(b, user, transactionId, betId), pool);
      return { balance: plain(r.balance), transaction_id: transactionId };
    } catch (e) {
      // The round was already paid: taking a win back is a decision for a person. HZURA gets the balance as it is; the callback log shows it.
      if (e instanceof WalletError && e.reason === 'BET_ALREADY_PAID') return { balance: plain(await readBalance(user.id, WALLET_CURRENCY, pool)), transaction_id: transactionId, _logged: 'ROLLBACK_AFTER_WIN' };
      throw e;
    }
  },
};

const REFUSAL = {
  INSUFFICIENT: [409, 'insufficient_balance'], PLAYER_BLOCKED: [403, 'player_blocked'], PLAYER_NOT_FOUND: [404, 'player_not_found'],
  BET_EXISTS: [400, 'invalid_request'], BET_CANCELLED: [400, 'invalid_request'], CONFLICT: [400, 'invalid_request'], INVALID: [400, 'invalid_request'],
  BET_NOT_FOUND: [400, 'invalid_request'], BET_ALREADY_PAID: [400, 'invalid_request'],
};

let lastPrune = 0;
function prune(pool) {
  const now = Date.now();
  if (now - lastPrune < 10 * 60 * 1000) return;
  lastPrune = now;
  pool.query('DELETE FROM ext_casino_callback_log WHERE created_at < $1', [now - 30 * 24 * 3600 * 1000]).catch(() => {});
}

export function createHzuraCallbackRouter({ getConfig = hzuraConfig, pool = defaultPool } = {}) {
  const router = express.Router();
  // Only refused requests (HTTP 4xx: bad signature...) count, so real play is never throttled.
  router.use(rateLimit({ windowMs: 60 * 1000, max: 60, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false, message: { error: 'invalid_request', message: 'Too many refused requests' } }));
  router.use(express.raw({ type: () => true, limit: '16kb' }));

  router.post('/', async (req, res) => {
    const started = Date.now();
    const cfg = getConfig();
    if (!cfg.ready || !cfg.signingSecret) return res.status(404).json({ error: 'invalid_request', message: 'Not available' });
    let b = null; let op = 'unknown'; let code = 'OK'; let http = 200; let out; let detail = null;
    try {
      b = checkRequest(req, cfg);
      op = typeof b.operation === 'string' ? b.operation : 'unknown';
      if (!Object.hasOwn(HANDLERS, op)) throw new Refuse(400, 'invalid_request', 'operation');
      out = await HANDLERS[op](b, pool);
      if (out._logged) { detail = out._logged; delete out._logged; }
    } catch (e) {
      if (e instanceof Refuse) { http = e.status; code = e.error; detail = e.message; out = { error: e.error, message: e.message }; }
      else if (e instanceof WalletError) { const [s, c] = REFUSAL[e.reason] || [400, 'invalid_request']; http = s; code = c; detail = `${e.reason}: ${e.message}`; out = { error: c, message: e.reason }; }
      else { http = 500; code = 'internal'; detail = 'internal error'; out = { error: 'internal_error', message: 'Internal error' }; console.error(`[hzura] callback ${op} failed:`, e.message); }
    }
    res.status(http).json(out);
    const id = (v) => (typeof v === 'string' ? v.slice(0, 128) : null);
    if (code !== 'OK' || op !== 'BALANCE') {
      pool.query('INSERT INTO ext_casino_callback_log (provider, endpoint, trace_id, transaction_id, code, detail, duration_ms, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [PROVIDER, op.toLowerCase().slice(0, 32), id(b?.round_id), id(b?.transaction_id), code, detail, Date.now() - started, started]).catch((e) => console.error('[hzura] callback log failed:', e.message));
    }
    prune(pool);
    return undefined;
  });
  router.use((req, res) => res.status(404).json({ error: 'invalid_request', message: 'Not available' }));
  // eslint-disable-next-line no-unused-vars
  router.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.status ? 'invalid_request' : 'internal_error', message: 'Bad request' }));
  return router;
}
