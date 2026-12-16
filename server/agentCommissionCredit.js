// Nightly agent commission credit. Owner's decision 16.12.2026:
//   - every night after 00:00 (Europe/Tirane) the commission each agent earned on the previous day's tickets is ADDED to his
//     credit (balance in lek / balance_eur in euro) as new credit -- nobody's balance is reduced for it;
//   - the commission is the one of the commission report (commission.js): 4% of the stake for a ticket with one result,
//     8% with two or more, on every ticket of the day that is not cancelled / refunded (open tickets included, as in the report);
//     tickets of the agent's players and the agent's own tickets;
//   - a ticket cancelled or refunded (VOID) after its commission was credited gives it back: it is taken off the agent's credit;
//   - only tickets from COMMISSION_CREDIT_START (default 2026-12-16) on: nothing from before is paid.
// It runs every 10 minutes but only ever credits tickets placed BEFORE the last local midnight, and every ticket only once
// (agent_commission_credits.bet_id is the primary key), so a restart or a late run at 03:00 pays the night exactly once.
// Each credit is one transactions row per agent and currency, type COMMISSION_TO_AGENT (reference 'commission:YYYY-MM-DD');
// a take-back is COMMISSION_REVERSAL. Lek and euro are never mixed.
import pool from './db.js';
import { COMMISSION_SINGLE_PCT, COMMISSION_MULTI_PCT, MULTI_RESULT_MARKET_RE, REPORT_TZ, zonedMidnight, parseDay } from './commission.js';

const LOCK_KEY = 365365002;
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export const commissionCreditEnabled = () => String(process.env.COMMISSION_CREDIT ?? '1') !== '0';
export function creditStart(env = process.env) {
  const d = parseDay(String(env.COMMISSION_CREDIT_START || '2026-12-16'));
  return d ? zonedMidnight(d.y, d.m, d.d, REPORT_TZ) : zonedMidnight(2026, 12, 16, REPORT_TZ);
}
// The start (ms) of the current local day in Europe/Tirane: tickets before it belong to finished days.
export function lastLocalMidnight(now = Date.now(), tz = REPORT_TZ) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
  const d = parseDay(p);
  return zonedMidnight(d.y, d.m, d.d, tz);
}

// Net per agent and currency: credits of newly paid tickets minus commission of credited tickets that were cancelled since.
// A take-back larger than the agent's credit is never forced below zero: it waits (stays pending) and is netted against the
// next nights' commission. Pure, unit tested.
export function planMoves(newCredits, reversals, balances) {
  const key = (a, c) => a + '|' + c;
  const per = new Map();
  const get = (a, c) => { const k = key(a, c); if (!per.has(k)) per.set(k, { agentId: a, currency: c, credit: 0, reverse: 0, betIds: [], reversalIds: [] }); return per.get(k); };
  for (const r of newCredits) { const e = get(r.agent_id, r.currency); e.credit += Number(r.amount); e.betIds.push(r.bet_id); }
  for (const r of reversals) { const e = get(r.agent_id, r.currency); e.reverse += Number(r.amount); e.reversalIds.push(r.bet_id); }
  const out = [];
  for (const e of per.values()) {
    const credit = round2(e.credit), reverse = round2(e.reverse);
    const balance = Number((balances.get(e.agentId) || {})[e.currency]) || 0;
    if (credit - reverse >= 0 || balance + credit - reverse >= 0) {
      out.push({ ...e, credit, reverse, net: round2(credit - reverse), applyReversals: true });
    } else {
      out.push({ ...e, credit, reverse: 0, net: credit, applyReversals: false, reversalIds: [] }); // take-back waits
    }
  }
  return out;
}

export async function runCommissionCredit({ now = Date.now(), db = pool } = {}) {
  if (!commissionCreditEnabled()) return { disabled: true };
  const start = creditStart();
  const until = lastLocalMidnight(now);
  if (until <= start) return { credited: 0, note: 'no finished day since COMMISSION_CREDIT_START yet' };
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows: [lock] } = await client.query('SELECT pg_try_advisory_xact_lock($1) AS ok', [LOCK_KEY]);
    if (!lock.ok) { await client.query('ROLLBACK'); return { skipped: 'another run in progress' }; }
    // 1. new commission of finished days (each ticket once)
    const { rows: newCredits } = await client.query(
      `INSERT INTO agent_commission_credits (bet_id, agent_id, currency, amount, day, credited_at)
       SELECT b.id, ag.id, CASE WHEN b.currency = 'EUR' THEN 'EUR' ELSE 'ALL' END,
              b.stake * (CASE WHEN (SELECT COALESCE(SUM(CASE WHEN s.market_name ~* $5 THEN 2 ELSE 1 END), 0) FROM bet_selections s WHERE s.bet_id = b.id) >= 2
                              THEN $4::numeric ELSE $3::numeric END) / 100,
              to_char(to_timestamp(b.created_at / 1000.0) AT TIME ZONE $6, 'YYYY-MM-DD'), $7
         FROM bets b
         JOIN users u ON u.id = b.user_id
         JOIN users ag ON ag.id = CASE WHEN u.role = 'AGENT' THEN u.id ELSE u.agent_id END AND ag.role = 'AGENT'
        WHERE b.created_at >= $1 AND b.created_at < $2 AND b.status NOT IN ('CANCELLED', 'VOID') AND b.stake > 0
       ON CONFLICT (bet_id) DO NOTHING
       RETURNING bet_id, agent_id, currency, amount, day`,
      [start, until, COMMISSION_SINGLE_PCT, COMMISSION_MULTI_PCT, MULTI_RESULT_MARKET_RE, REPORT_TZ, now]
    );
    // 2. credited tickets cancelled / refunded since
    const { rows: reversals } = await client.query(
      `SELECT c.bet_id, c.agent_id, c.currency, c.amount FROM agent_commission_credits c JOIN bets b ON b.id = c.bet_id
        WHERE c.reversed_at IS NULL AND b.status IN ('CANCELLED', 'VOID') FOR UPDATE OF c`);
    const agentIds = [...new Set([...newCredits, ...reversals].map((r) => r.agent_id))];
    if (!agentIds.length) { await client.query('COMMIT'); return { credited: 0, reversed: 0 }; }
    const { rows: agents } = await client.query('SELECT id, admin_id, balance, balance_eur FROM users WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE', [agentIds]);
    const byId = new Map(agents.map((a) => [a.id, a]));
    const balances = new Map(agents.map((a) => [a.id, { ALL: Number(a.balance), EUR: Number(a.balance_eur) }]));
    const days = [...new Set(newCredits.map((r) => r.day))].sort();
    const reference = 'commission:' + (days.length ? (days.length === 1 ? days[0] : days[0] + '..' + days[days.length - 1]) : 'reversal');
    const out = { credited: 0, reversed: 0, agents: [], days };
    for (const mv of planMoves(newCredits, reversals, balances)) {
      const ag = byId.get(mv.agentId);
      if (!ag) continue;
      const col = mv.currency === 'EUR' ? 'balance_eur' : 'balance';
      const actor = ag.admin_id || ag.id; // transactions.actor_id must be a user: the agent's admin (the credit's owner)
      let bal = Number(mv.currency === 'EUR' ? ag.balance_eur : ag.balance);
      const write = async (type, signed) => {
        const before = bal; const after = round2(bal + signed);
        await client.query(`UPDATE users SET ${col} = ${col} + $1 WHERE id = $2`, [signed, ag.id]);
        // credit: no source (new money), target = agent. take-back: source = agent (his credit goes down), target = agent too.
        await client.query(
          `INSERT INTO transactions (actor_id, source_id, target_id, amount, type, reference, source_balance_before, source_balance_after, target_balance_before, target_balance_after, created_at, currency)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [actor, signed < 0 ? ag.id : null, ag.id, Math.abs(signed), type, reference, signed < 0 ? before : null, signed < 0 ? after : null, before, after, now, mv.currency]);
        bal = after;
      };
      if (mv.credit > 0) { await write('COMMISSION_TO_AGENT', mv.credit); out.credited += mv.credit; }
      if (mv.applyReversals && mv.reverse > 0) {
        await write('COMMISSION_REVERSAL', -mv.reverse);
        out.reversed += mv.reverse;
      }
      if (mv.applyReversals && mv.reversalIds.length) await client.query('UPDATE agent_commission_credits SET reversed_at = $2 WHERE bet_id = ANY($1::text[])', [mv.reversalIds, now]);
      out.agents.push({ agentId: ag.id, currency: mv.currency, credit: mv.credit, reverse: mv.applyReversals ? mv.reverse : 0, waitingReverse: mv.applyReversals ? 0 : round2(reversals.filter((r) => r.agent_id === ag.id && r.currency === mv.currency).reduce((a, r) => a + Number(r.amount), 0)) });
    }
    await client.query('COMMIT');
    out.credited = round2(out.credited); out.reversed = round2(out.reversed);
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export function startCommissionCreditLoop() {
  if (!commissionCreditEnabled()) { console.log('[commission-credit] off (COMMISSION_CREDIT=0)'); return; }
  let busy = false;
  const tick = () => {
    if (busy) return;
    busy = true;
    runCommissionCredit().then((r) => { if (r && (r.credited || r.reversed)) console.log('[commission-credit] ' + JSON.stringify(r)); })
      .catch((err) => console.error('[commission-credit] failed:', err.message))
      .finally(() => { busy = false; });
  };
  setTimeout(tick, 60 * 1000);
  const t = setInterval(tick, 10 * 60 * 1000);
  if (t.unref) t.unref();
  console.log('[commission-credit] agents\' commission is added to their credit after 00:00 ' + REPORT_TZ + ', tickets from ' + new Date(creditStart()).toISOString());
}

// An agent's commission credits (and take-backs), newest first: what his panel shows.
export async function agentCommissionHistory(agentId, { limit = 60, db = pool } = {}) {
  const { rows } = await db.query(
    `SELECT id, amount, currency, type, reference, created_at FROM transactions
      WHERE target_id = $1 AND type IN ('COMMISSION_TO_AGENT', 'COMMISSION_REVERSAL') ORDER BY created_at DESC, id DESC LIMIT $2`,
    [agentId, Math.min(500, Math.max(1, Number(limit) || 60))]);
  return rows.map((r) => ({ id: r.id, at: Number(r.created_at), currency: r.currency === 'EUR' ? 'EUR' : 'ALL', amount: Number(r.amount),
    kind: r.type === 'COMMISSION_TO_AGENT' ? 'CREDIT' : 'REVERSAL', day: String(r.reference || '').replace(/^commission:/, '') }));
}
