// Single-wallet callbacks: AG calls {MERCHANT-URL}/wallet/... during play. MERCHANT-URL = https://<site>/api/ag-wallet
//
// /wallet/win is implemented from AG's published field list. The fields of the other four are not published: their handlers read the
// same names /wallet/win uses and stay closed until they are listed in AG_CONTRACT.callbacks (after AG confirms them in writing).
import express from 'express';
import rateLimit from 'express-rate-limit';
import { createHash } from 'crypto';
import defaultPool from '../../db.js';
import { agConfig, PROVIDER, walletCurrencyFor } from './config.js';
import { sign, signatureMatches, parseTimestamp } from './sign.js';
import { applyBet, applySettle, applyCancel, readBalance, userByPlayerId, WalletError } from '../wallet.js';
import { getAgAccess } from './access.js';
import { canOpenCasino, getCasinoAccess } from '../../casinoAccess.js';

const MSG = {
  C10000: 'Request succeeded', C10001: 'Base service exception', C10002: 'Request parameter error', C10003: 'Invalid request header',
  C10004: 'Signature error', C20001: 'Merchant code absent', G20001: 'Player ID empty', G30001: 'Game user session expired', G30003: 'Player balance insufficient',
};
// Our refusal -> the published AG code that fits best. AG publishes no code for "unknown player / bet": C10002.
const CODE = { INSUFFICIENT: 'G30003', PLAYER_BLOCKED: 'G30001' };

class Refuse extends Error { constructor(code, detail, http = 200) { super(detail); this.code_ = code; this.http = http; } }

const str = (b, k, max = 128) => {
  const v = b[k];
  if (typeof v !== 'string' || !v || v.length > max) throw new Refuse(k === 'playerId' && !v ? 'G20001' : 'C10002', `field ${k}`);
  return v;
};
// AG's own example sends betTime / settledTime as numbers (1703498999000) although the table says string: both are accepted.
const time = (b, k) => {
  const v = b[k];
  if (!((typeof v === 'string' && v && v.length <= 64) || (typeof v === 'number' && Number.isSafeInteger(v) && v > 0))) throw new Refuse('C10002', `field ${k}`);
  return String(v);
};
// isFree / isEnd: AG's real calls do not always send a JSON boolean. Accept true/false, "true"/"false", 1/0; a missing flag falls back to `def`.
const flag = (b, k, def) => {
  const v = b[k];
  if (v === undefined || v === null || v === '') return def;
  if (v === true || v === 1 || v === '1' || v === 'true') return true;
  if (v === false || v === 0 || v === '0' || v === 'false') return false;
  throw new Refuse('C10002', `field ${k}`);
};

async function checkRequest(req, endpoint, cfg, pool) {
  if (cfg.callbackIps.length && !cfg.callbackIps.includes(String(req.ip).replace(/^::ffff:/, ''))) throw new Refuse('C10003', 'ip not allowed', 403);
  const h = (n) => req.get(n);
  const merchantCode = h('X-MERCHANT-CODE'); const timestamp = h('X-TIMESTAMP'); const nonce = h('X-NONCE');
  if (!merchantCode) throw new Refuse('C20001', 'no merchant code', 401);
  if (!timestamp || !nonce || nonce.length > 128 || !h('X-CONTENT-PROCESSING-TYPE')) throw new Refuse('C10003', 'missing header', 401);
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const expected = sign({ merchantCode: cfg.merchantCode, timestamp, nonce, body, secretKey: cfg.secretKey });
  if (merchantCode !== cfg.merchantCode || !signatureMatches(h('X-SIGN'), expected)) throw new Refuse('C10004', 'signature', 401);
  const at = parseTimestamp(cfg.contract.timestampFormat, timestamp);
  if (at === null || Math.abs(Date.now() - at) > cfg.maxSkewMs) throw new Refuse('C10003', 'timestamp outside the window', 401);

  // The signature does not cover the path, so the nonce is tied to it: a signed /wallet/win cannot be sent to /wallet/bet.
  const requestHash = createHash('sha256').update(`${endpoint}\n`).update(body).digest('hex');
  const ins = await pool.query('INSERT INTO ext_casino_nonces (provider, nonce, request_hash, created_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [PROVIDER, nonce, requestHash, Date.now()]);
  if (!ins.rowCount) {
    const { rows } = await pool.query('SELECT request_hash FROM ext_casino_nonces WHERE provider = $1 AND nonce = $2', [PROVIDER, nonce]);
    // An exact resend of a money callback is a retry: the transactionId answers it with the stored result.
    const retry = rows[0]?.request_hash === requestHash && ['bet', 'win', 'cancel'].includes(endpoint);
    if (!retry) throw new Refuse('C10003', 'nonce already used', 401);
  }
  let json;
  try { json = JSON.parse(body.toString('utf8')); } catch { json = null; }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Refuse('C10002', 'body is not a JSON object');
  return json;
}

async function playerOf(b, cfg, pool) {
  const user = await userByPlayerId(PROVIDER, str(b, 'playerId'), pool);
  if (!user) throw new Refuse('C10002', 'unknown player');
  const code = str(b, 'currencyCode', 32);
  const currency = walletCurrencyFor(cfg, code);
  if (!currency) throw new Refuse('C10002', 'unknown currency');
  return { user, currency, code };
}
const operation = (b, p) => ({
  provider: PROVIDER, traceId: str(b, 'reqTraceId'), transactionId: str(b, 'transactionId'), betId: str(b, 'betId'),
  roundId: str(b, 'roundId'), gameCode: str(b, 'gameCode'), userId: p.user.id, currency: p.currency,
});
// The super admin's switches also stop NEW stakes of sessions that are already open. Wins and cancellations always go through.
async function playOpen(user) {
  if (!canOpenCasino(await getCasinoAccess(), user.role) || !canOpenCasino(await getAgAccess(), user.role)) throw new WalletError('PLAYER_BLOCKED', 'casino closed');
}
const moneyData = (r) => ({ merchantBetId: r.merchantRef, balance: r.balance });

const HANDLERS = {
  async balance(b, cfg, pool) {
    const p = await playerOf(b, cfg, pool);
    return { balance: await readBalance(p.user.id, p.currency, pool) };
  },
  async player(b, cfg, pool) {
    const p = await playerOf(b, cfg, pool);
    const have = { playerId: b.playerId, nickName: 'Player', avatarUrl: '', currencyCode: p.code, balance: await readBalance(p.user.id, p.currency, pool) };
    return Object.fromEntries(Object.entries(cfg.contract.playerResponse || {}).filter(([, from]) => from in have).map(([to, from]) => [to, have[from]]));
  },
  async bet(b, cfg, pool) {
    const p = await playerOf(b, cfg, pool);
    const op = { ...operation(b, p), betAmount: str(b, 'betAmount', 32) };
    await assertOpenUnlessSeen('bet', op, p.user, pool);
    return moneyData(await applyBet(op, pool));
  },
  async win(b, cfg, pool) {
    const p = await playerOf(b, cfg, pool);
    const type = str(b, 'type', 16);
    if (type !== 'win' && type !== 'bet_win') throw new Refuse('C10002', 'field type');
    time(b, 'betTime'); time(b, 'settledTime');
    const isFree = flag(b, 'isFree', false);
    const op = { ...operation(b, p), type, betAmount: str(b, 'betAmount', 32), winAmount: str(b, 'winAmount', 32), isEnd: flag(b, 'isEnd', true) };
    if (type === 'bet_win' && isFree && Number(op.betAmount) > 0) {
      if (!cfg.contract.freeStake) throw new Refuse('C10002', 'free game with a stake: AG_CONTRACT.freeStake is not set');
      op.debitStake = cfg.contract.freeStake === 'debit';
    }
    if (type === 'bet_win') await assertOpenUnlessSeen('settle', op, p.user, pool);
    return moneyData(await applySettle(op, pool));
  },
  async cancel(b, cfg, pool) {
    const p = await playerOf(b, cfg, pool);
    return moneyData(await applyCancel(operation(b, p), pool));
  },
};
// A retry of something already booked must get its stored answer even if the casino was closed in between.
async function assertOpenUnlessSeen(action, op, user, pool) {
  const { rowCount } = await pool.query('SELECT 1 FROM ext_casino_transactions WHERE provider = $1 AND action = $2 AND transaction_id = $3', [op.provider, action, op.transactionId]);
  if (!rowCount) await playOpen(user);
}

let lastPrune = 0;
function prune(pool, cfg) {
  const now = Date.now();
  if (now - lastPrune < 10 * 60 * 1000) return;
  lastPrune = now;
  pool.query('DELETE FROM ext_casino_nonces WHERE created_at < $1', [now - 3 * cfg.maxSkewMs]).catch(() => {});
  pool.query('DELETE FROM ext_casino_callback_log WHERE created_at < $1', [now - 30 * 24 * 3600 * 1000]).catch(() => {});
}

export function createAgCallbackRouter({ getConfig = agConfig, pool = defaultPool } = {}) {
  const router = express.Router();
  // Only refused requests (HTTP 4xx: bad signature, replay...) count, so real play is never throttled.
  router.use(rateLimit({ windowMs: 60 * 1000, max: 60, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false, message: { code: 'C10001', msg: MSG.C10001, success: false } }));
  router.use(express.raw({ type: () => true, limit: '32kb' }));

  const route = (path, endpoint) => router.post(path, async (req, res) => {
    const started = Date.now();
    const cfg = getConfig();
    if (!cfg.ready || !cfg.contract.callbacks.includes(endpoint)) return res.status(404).json({ code: 'C10001', msg: 'Not available', success: false });
    let b = null; let code = 'C10000'; let detail = null; let http = 200; let data;
    try {
      b = await checkRequest(req, endpoint, cfg, pool);
      data = await HANDLERS[endpoint](b, cfg, pool);
    } catch (e) {
      if (e instanceof Refuse) { code = e.code_; detail = e.message; http = e.http; }
      else if (e instanceof WalletError) { code = CODE[e.reason] || 'C10002'; detail = `${e.reason}: ${e.message}`; }
      else { code = 'C10001'; http = 500; detail = 'internal error'; console.error(`[ag] callback ${endpoint} failed:`, e.message); }
    }
    res.status(http).json({ code, msg: MSG[code], success: code === 'C10000', ...(data ? { data } : {}) });
    const id = (v) => (typeof v === 'string' ? v.slice(0, 128) : null);
    // Before the signature is checked nothing of the request is stored; health of balance polls is not worth a row each.
    if (code !== 'C10000' || endpoint !== 'balance') {
      pool.query('INSERT INTO ext_casino_callback_log (provider, endpoint, trace_id, transaction_id, code, detail, duration_ms, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [PROVIDER, endpoint, id(b?.reqTraceId), id(b?.transactionId), code, detail, Date.now() - started, started]).catch((e) => console.error('[ag] callback log failed:', e.message));
    }
    prune(pool, cfg);
    return undefined;
  });
  route('/wallet/balance', 'balance');
  route('/player/info', 'player');
  route('/wallet/bet', 'bet');
  route('/wallet/win', 'win');
  route('/wallet/cancel', 'cancel');
  router.use((req, res) => res.status(404).json({ code: 'C10001', msg: 'Not available', success: false }));
  // eslint-disable-next-line no-unused-vars
  router.use((err, req, res, next) => res.status(err.status || 500).json({ code: err.status ? 'C10002' : 'C10001', msg: MSG[err.status ? 'C10002' : 'C10001'], success: false }));
  return router;
}
