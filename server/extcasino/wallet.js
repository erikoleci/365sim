// Single-wallet adapter for external casino providers. The balance authority stays users.balance (lek) / users.balance_eur (euro),
// the same columns the bets and our own casino use; nothing here keeps a second balance. Provider-neutral: a provider's adapter
// (server/extcasino/ag/) verifies and parses its callbacks, then calls these three functions.
//
// Every operation is ONE transaction that first locks the player's row (the same lock bets.js / casino.js take), so callbacks,
// sports bets and our own games on one account can never interleave. A repeated transactionId returns the stored result.
import { createHash, randomUUID } from 'crypto';
import defaultPool from '../db.js';
import { walletColumn, allowsCurrency } from '../ledger.js';

export class WalletError extends Error {
  constructor(reason, detail) { super(detail || reason); this.name = 'WalletError'; this.reason = reason; }
}

// Amounts stay strings end to end and are added by Postgres NUMERIC: no binary-float rounding on money.
const AMOUNT = /^\d{1,12}(?:\.(\d+))?$/;
export function parseAmount(v) {
  if (typeof v !== 'string') throw new WalletError('INVALID', 'amount must be a string');
  const m = AMOUNT.exec(v);
  if (!m) throw new WalletError('INVALID', 'invalid amount');
  const decimals = m[1] || '';
  if (/[1-9]/.test(decimals.slice(2))) throw new WalletError('INVALID', 'more than 2 decimals');
  return `${v.split('.')[0]}.${decimals.slice(0, 2).padEnd(2, '0')}`;
}
export const formatAmount = (n) => Number(n).toFixed(2);

const fingerprintOf = (o) => createHash('sha256').update(JSON.stringify([o.userId, o.currency, o.gameCode ?? null, o.roundId ?? null, o.betId, o.debit, o.credit, o.kind])).digest('hex');
const roundKey = (provider, betId) => `${provider}:${betId}`;

async function readTx(client, o, action) {
  const { rows } = await client.query(
    'SELECT * FROM ext_casino_transactions WHERE provider = $1 AND action = $2 AND transaction_id = $3', [o.provider, action, o.transactionId]);
  return rows[0] || null;
}

function replay(row, fingerprint) {
  if (row.fingerprint !== fingerprint) throw new WalletError('CONFLICT', 'transactionId already used with other data');
  if (row.status === 'REJECTED') throw new WalletError(row.reject_reason, 'already rejected');
  return { merchantRef: row.merchant_ref, balance: formatAmount(row.balance_after), duplicate: true };
}

// plan(client, { user, bet, balance }) decides what happens: { debit, credit, bet } to apply, or { reject } to store a final refusal.
async function run(action, o, plan, pool) {
  const fingerprint = fingerprintOf(o);
  const col = walletColumn(o.currency);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: users } = await client.query(`SELECT id, role, is_active, account_currency, ${col} AS bal FROM users WHERE id = $1 FOR UPDATE`, [o.userId]);
    const user = users[0];
    if (!user) throw new WalletError('PLAYER_NOT_FOUND');
    const seen = await readTx(client, o, action);
    if (seen) { const r = replay(seen, fingerprint); await client.query('COMMIT'); return r; }

    const { rows: bets } = await client.query('SELECT * FROM ext_casino_bets WHERE provider = $1 AND bet_id = $2 FOR UPDATE', [o.provider, o.betId]);
    const bet = bets[0] || null;
    if (bet && (bet.user_id !== o.userId || bet.currency !== o.currency)) throw new WalletError('CONFLICT', 'betId belongs to another player or currency');

    const p = plan({ user, bet, allowed: user.is_active !== false && allowsCurrency(user.account_currency, o.currency) });
    const debit = p.debit ?? '0.00'; const credit = p.credit ?? '0.00';
    let after = null;
    let reject = p.reject || null;
    if (!reject) {
      // The stake must be covered BEFORE the win of the same callback is added.
      const { rows } = await client.query(`UPDATE users SET ${col} = ${col} - $1::numeric + $2::numeric WHERE id = $3 AND ${col} >= $1::numeric RETURNING ${col} AS bal`, [debit, credit, o.userId]);
      if (rows[0]) after = rows[0].bal; else reject = 'INSUFFICIENT';
    }
    const now = Date.now();
    const ref = randomUUID();
    await client.query(
      `INSERT INTO ext_casino_transactions (provider, action, transaction_id, merchant_ref, bet_id, round_id, game_code, user_id, currency,
         debit, credit, balance_before, balance_after, status, reject_reason, fingerprint, trace_id, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [o.provider, action, o.transactionId, ref, o.betId, o.roundId ?? null, o.gameCode ?? null, o.userId, o.currency,
        reject ? '0.00' : debit, reject ? '0.00' : credit, user.bal, reject ? user.bal : after, reject ? 'REJECTED' : 'APPLIED', reject, fingerprint, o.traceId ?? null, now]);
    if (reject) { await client.query('COMMIT'); throw Object.assign(new WalletError(reject), { committed: true }); }

    const status = p.status;
    const cancelled = status === 'CANCELLED';
    const { rows: saved } = await client.query(
      `INSERT INTO ext_casino_bets (provider, bet_id, user_id, currency, game_code, round_id, opened_by, staked, paid, status, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)
       ON CONFLICT (provider, bet_id) DO UPDATE SET
         staked = CASE WHEN $12 THEN 0 ELSE ext_casino_bets.staked + EXCLUDED.staked END,
         paid = CASE WHEN $12 THEN 0 ELSE ext_casino_bets.paid + EXCLUDED.paid END,
         status = EXCLUDED.status, updated_at = EXCLUDED.updated_at
       RETURNING staked, paid, created_at, game_code`,
      [o.provider, o.betId, o.userId, o.currency, o.gameCode ?? null, o.roundId ?? null, o.kind, cancelled ? '0.00' : debit, cancelled ? '0.00' : credit, status, now, cancelled]);
    // casino_rounds is what the existing casino reports read (admin, agent, player): one row per bet of the provider.
    const b = saved[0];
    if (!(cancelled && (!bet || bet.opened_by === 'cancel'))) {
      await client.query(
        `INSERT INTO casino_rounds (id, user_id, game, currency, stake, payout, status, created_at, resolved_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO UPDATE SET stake = EXCLUDED.stake, payout = EXCLUDED.payout, status = EXCLUDED.status, resolved_at = EXCLUDED.resolved_at`,
        [roundKey(o.provider, o.betId), o.userId, `${o.provider}:${b.game_code ?? 'game'}`, o.currency, b.staked, b.paid,
          cancelled ? 'CANCELLED' : status === 'SETTLED' ? 'FINISHED' : 'PENDING', b.created_at, status === 'OPEN' ? null : now]);
    }
    await client.query('COMMIT');
    return { merchantRef: ref, balance: formatAmount(after), duplicate: false };
  } catch (err) {
    if (!err.committed) await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Two callbacks with the same id for DIFFERENT players do not share the row lock: the loser hits the UNIQUE key, and on the second
// pass finds the winner's row and answers from it.
async function runOnce(action, o, plan, pool) {
  try { return await run(action, o, plan, pool); } catch (err) {
    if (err.code !== '23505') throw err;
    return run(action, o, plan, pool);
  }
}

/** Takes the stake. A player who is disabled, or without enough credit, is refused for good (the same id never succeeds later). */
export function applyBet(o, pool = defaultPool) {
  const debit = parseAmount(o.betAmount);
  return runOnce('bet', { ...o, debit, credit: '0.00', kind: 'bet' }, ({ bet, allowed }) => {
    if (bet) return { reject: bet.status === 'CANCELLED' ? 'BET_CANCELLED' : 'BET_EXISTS' };
    if (!allowed) return { reject: 'PLAYER_BLOCKED' };
    return { debit, status: 'OPEN' };
  }, pool);
}

/**
 * type 'win': pays a bet taken before with applyBet (betAmount is information only).
 * type 'bet_win': takes the stake and pays the win in one step. `o.debitStake` false = the stake is not taken (free game).
 */
export function applySettle(o, pool = defaultPool) {
  const combined = o.type === 'bet_win';
  const stake = parseAmount(o.betAmount);
  const credit = parseAmount(o.winAmount);
  const debit = combined && o.debitStake !== false ? stake : '0.00';
  return runOnce('settle', { ...o, debit, credit, kind: o.type }, ({ bet, allowed }) => {
    if (bet?.status === 'CANCELLED') return { reject: 'BET_CANCELLED' };
    if (combined) {
      if (bet && bet.opened_by !== 'bet_win') return { reject: 'BET_EXISTS' }; // its stake was already taken by applyBet
      if (!allowed) return { reject: 'PLAYER_BLOCKED' };
    } else if (!bet) {
      throw new WalletError('BET_NOT_FOUND'); // not stored: the bet may still be on its way, a later retry must be able to succeed
    }
    // A win of a bet already taken is always paid, also to an account disabled in the meantime.
    return { debit, credit, status: o.isEnd === false ? 'OPEN' : 'SETTLED' };
  }, pool);
}

/** Rollback: gives the stake of a bet back once. Unknown bet = remembered, so that bet is refused if it arrives late. */
export function applyCancel(o, pool = defaultPool) {
  return runOnce('cancel', { ...o, debit: '0.00', credit: '0.00', kind: 'cancel' }, ({ bet }) => {
    if (!bet || bet.status === 'CANCELLED') return { status: 'CANCELLED' };
    if (Number(bet.paid) > 0) return { reject: 'BET_ALREADY_PAID' }; // taking a paid win back is a decision for a person
    return { credit: formatAmount(bet.staked), status: 'CANCELLED' };
  }, pool);
}

export async function readBalance(userId, currency, pool = defaultPool) {
  const { rows } = await pool.query(`SELECT ${walletColumn(currency)} AS bal FROM users WHERE id = $1`, [userId]);
  if (!rows[0]) throw new WalletError('PLAYER_NOT_FOUND');
  return formatAmount(rows[0].bal);
}

export async function playerIdFor(provider, userId, pool = defaultPool) {
  await pool.query('INSERT INTO ext_casino_players (provider, ext_player_id, user_id, created_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
    [provider, randomUUID().replace(/-/g, '').slice(0, 24), userId, Date.now()]);
  const { rows } = await pool.query('SELECT ext_player_id FROM ext_casino_players WHERE provider = $1 AND user_id = $2', [provider, userId]);
  return rows[0].ext_player_id;
}
export async function userByPlayerId(provider, extPlayerId, pool = defaultPool) {
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.role, u.is_active, u.account_currency FROM ext_casino_players p JOIN users u ON u.id = p.user_id WHERE p.provider = $1 AND p.ext_player_id = $2`, [provider, extPlayerId]);
  return rows[0] || null;
}
