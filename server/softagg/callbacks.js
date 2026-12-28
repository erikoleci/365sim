// SoftAggregator wallet callbacks: GET ?action=balance|debit|credit (seamless wallet on the existing balances, through the shared
// adapter server/extcasino/wallet.js, so locking, de-duplication by call_id and the casino reports work as for every provider).
//
// Safety, in order: SOFTAGG_WALLET=1 must be set; the call must be signed (key = md5(timestamp + salt), 30 s window, and the HMAC
// header when one is sent); the player must be a super admin while the test lasts; one bet may not exceed SOFTAGG_MAX_BET.
// Always HTTP 200, errors in the JSON body (the provider's rule). Amounts and balances are integer cents.
import express from 'express';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import defaultPool from '../db.js';
import { softaggConfig } from './config.js';
import { applyBet, applySettle, readBalance, userByPlayerId, WalletError } from '../extcasino/wallet.js';
import { isSuperAdmin } from '../roles.js';

export const PROVIDER = 'softagg';
const CURRENCIES = ['ALL', 'EUR'];

const cents = (amount) => Math.round(Number(amount) * 100);
const toAmount = (c) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;
const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

export function signatureOk(query, headers, cfg, nowMs = Date.now()) {
  const ts = Number(query.timestamp);
  if (!Number.isFinite(ts)) return false;
  const seconds = ts > 1e12 ? ts / 1000 : ts;
  if (Math.abs(nowMs / 1000 - seconds) > 30) return false;
  if (!same(query.key ?? '', createHash('md5').update(String(query.timestamp) + cfg.salt).digest('hex'))) return false;
  const header = headers['x-signature'];
  if (header) {
    const base = Object.keys(query).sort().map((k) => `${k}=${query[k]}`).join('&');
    if (!same(String(header).toLowerCase(), createHmac('sha256', cfg.salt).update(base).digest('hex'))) return false;
  }
  return true;
}

const maxBetCents = (env) => { const v = Number(env.SOFTAGG_MAX_BET ?? 20); return Math.round((Number.isFinite(v) && v > 0 ? v : 20) * 100); };

export function createSoftaggCallbackRouter({ pool = defaultPool, getConfig = softaggConfig, env = process.env, now = () => Date.now() } = {}) {
  const router = express.Router();
  router.get('/', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const fail = (error, balance = 0, why = '') => { if (why) console.log(`[softagg-wallet] ${req.query.action} refused: ${why}`); return res.status(200).json({ error, balance }); };
    try {
      const cfg = getConfig();
      const q = req.query;
      if (!cfg.ready || env.SOFTAGG_WALLET !== '1') return fail(2, 0, 'wallet off');
      if (!signatureOk(q, req.headers, cfg, now())) return fail(2, 0, 'bad signature');
      const action = String(q.action || '');
      const currency = String(q.currency || '').toUpperCase();
      if (!CURRENCIES.includes(currency)) return fail(2, 0, 'currency');
      const user = await userByPlayerId(PROVIDER, String(q.username || ''), pool);
      if (!user) return fail(2, 0, 'unknown player');
      if (cfg.walletRoles !== 'all' && !isSuperAdmin(user.role)) return fail(2, 0, 'player is not allowed in the test');
      const balanceNow = async () => cents(await readBalance(user.id, currency, pool));
      if (action === 'balance') return res.status(200).json({ error: 0, balance: await balanceNow() });
      if (action !== 'debit' && action !== 'credit') return fail(2, 0, 'action');

      const callId = String(q.call_id || '');
      const amount = String(q.amount ?? '');
      if (!callId || callId.length > 191 || !/^\d{1,12}$/.test(amount)) return fail(2, await balanceNow(), 'fields');
      const base = { provider: PROVIDER, transactionId: callId, roundId: q.round_id ? String(q.round_id).slice(0, 128) : null, gameCode: q.game_id ? String(q.game_id).slice(0, 64) : null, userId: user.id, currency };
      const rollback = String(q.rb || '') === '1';
      try {
        if (action === 'debit') {
          // Taking a paid win back needs a person: refused here and left in the log, not applied by guess.
          if (rollback) return fail(1, await balanceNow(), `rollback of a win (call ${callId}) needs a person`);
          if (Number(amount) > maxBetCents(env)) return fail(1, await balanceNow(), `bet over the limit (${amount})`);
          const r = await applyBet({ ...base, betId: callId, betAmount: toAmount(Number(amount)) }, pool);
          return res.status(200).json({ error: 0, balance: cents(r.balance) });
        }
        // credit: wins, refunds (rb=1), bonuses and free spins, also with no earlier debit.
        const r = await applySettle({ ...base, betId: `c-${callId}`, type: 'bet_win', betAmount: '0.00', winAmount: toAmount(Number(amount)), isEnd: true }, pool);
        return res.status(200).json({ error: 0, balance: cents(r.balance) });
      } catch (e) {
        if (e instanceof WalletError) return fail(e.reason === 'INSUFFICIENT' ? 1 : 2, await balanceNow().catch(() => 0), `${action} ${e.reason}`);
        throw e;
      }
    } catch (e) {
      console.error('[softagg-wallet] error', e?.message);
      return res.status(200).json({ error: 2, balance: 0 });
    }
  });
  return router;
}
