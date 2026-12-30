import express from 'express';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import pool from '../db.js';
import { requireAuth } from './auth.js';
import { logAudit } from '../auditLog.js';
import { transferBalance, transferBalances, amountParts, readWallet, normalizeAccountCurrency, disallowedPart, accountCurrencyError } from '../ledger.js';
import { deleteUserIfUnused, deleteBlockedMessage } from '../userDeletion.js';
import { userMetrics, buildCommissionReport, reportRange } from '../commission.js';
import { resultsReport, providerParam } from '../casinoStats.js';
import { canSeeResults } from '../casinoResultsAccess.js';
import { agentCommissionHistory } from '../agentCommissionCredit.js';

// Lek (bets.currency = 'ALL') and euro are never added together: each money column exists once per currency (_eur = euro).
const sumsIn = (cur, sfx) => `COALESCE(SUM(b.stake) FILTER (WHERE b.currency = '${cur}'), 0) AS turnover${sfx},
            COALESCE(SUM(b.potential_return - b.stake) FILTER (WHERE b.currency = '${cur}' AND b.status = 'WON'), 0) AS wins${sfx},
            COALESCE(SUM(b.stake) FILTER (WHERE b.currency = '${cur}' AND b.status = 'LOST'), 0) AS losses${sfx},
            COALESCE(SUM(b.stake) FILTER (WHERE b.currency = '${cur}' AND b.status = 'PENDING'), 0) AS pending${sfx}`;
const MONEY_SUMS = `${sumsIn('ALL', '')},
            ${sumsIn('EUR', '_eur')}`;

const router = express.Router();

// Only AGENT accounts may use these routes. ADMIN (Owner) keeps using the
// existing /api/admin/* routes untouched — this file is entirely new and
// additive, it does not replace or intercept any existing route.
function requireAgent(req, res, next) {
  if (req.user?.role !== 'AGENT') return res.status(403).json({ error: 'Agent access required' });
  next();
}

router.use(requireAuth, requireAgent);

function toPublicUser(row) {
  return {
    id: row.id, name: row.name, username: row.username,
    balance: row.balance, balanceEur: row.balance_eur ?? 0, accountCurrency: row.account_currency || 'BOTH', role: row.role, avatar: row.avatar,
    isActive: row.is_active, agentId: row.agent_id,
    commissionRate: row.commission_rate != null ? Number(row.commission_rate) : 0,
  };
}

// Loads the caller's own row FOR ownership checks below, always fresh
// (never trust the JWT payload for balance/role changes made after login).
async function loadSelf(req) {
  const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
  return rows[0] || null;
}

// --- SELF ---

router.get('/me', async (req, res) => {
  const self = await loadSelf(req);
  if (!self) return res.status(404).json({ error: 'Agent not found' });
  res.json({ agent: toPublicUser(self) });
});

// --- MY USERS ---
// Ownership is enforced server-side on every route below via
// `agent_id = req.user.id` in the SQL, never by trusting a client-supplied
// agentId — this is what stops Agent A from reading/editing Agent B's users
// by guessing an id in the URL (IDOR).

router.get('/users', async (req, res) => {
  // Optional offset/limit for real pagination as an agent's user base
  // grows; omitting them keeps the previous "return everything" behavior
  // for existing callers, just now also capped so one agent with a very
  // large roster can't trigger an unbounded SELECT.
  const limit = Math.min(Number(req.query.limit) || 5000, 5000);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const [{ rows }, { rows: countRows }] = await Promise.all([
    pool.query(
      'SELECT * FROM users WHERE agent_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3',
      [req.user.id, limit, offset]
    ),
    pool.query('SELECT COUNT(*)::int AS count FROM users WHERE agent_id = $1', [req.user.id]),
  ]);
  res.json({ users: rows.map(toPublicUser), total: countRows[0].count, limit, offset });
});

router.post('/users', async (req, res) => {
  const { name, username, password, initialBalance, initialBalanceEur } = req.body || {};
  const accountCurrency = normalizeAccountCurrency((req.body || {}).currency);
  if (!name || !username || !password) {
    return res.status(400).json({ error: 'name, username, and password are required' });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: 'Password must be at least 4 characters' });
  }
  // The agent opens the user in lek (initialBalance), in euro (initialBalanceEur) or in both.
  const startBalance = Number(initialBalance) || 0;
  const startBalanceEur = Number(initialBalanceEur) || 0;
  if (!Number.isFinite(startBalance) || !Number.isFinite(startBalanceEur) || startBalance < 0 || startBalanceEur < 0) {
    return res.status(400).json({ error: 'initial balance cannot be negative' });
  }

  if (disallowedPart(accountCurrency, [{ currency: 'ALL', amount: startBalance }, { currency: 'EUR', amount: startBalanceEur }])) {
    return res.status(400).json({ error: accountCurrencyError(accountCurrency) });
  }

  const wallet = await readWallet(req.user.id);
  if (startBalance > 0 && Number(wallet.balance) < startBalance) {
    return res.status(400).json({ error: 'Insufficient agent balance (lek) to fund initial balance' });
  }
  if (startBalanceEur > 0 && Number(wallet.balanceEur) < startBalanceEur) {
    return res.status(400).json({ error: 'Insufficient agent balance (euro) to fund initial balance' });
  }

  const { rows: existingRows } = await pool.query('SELECT id FROM users WHERE username = $1', [username]);
  if (existingRows[0]) return res.status(409).json({ error: 'Username already taken' });

  const id = randomUUID();
  const hash = await bcrypt.hash(password, 10);
  await pool.query(
    `INSERT INTO users (id, name, username, password_hash, balance, role, avatar, agent_id, created_at, account_currency)
     VALUES ($1,$2,$3,$4,0,'USER',$5,$6,$7,$8)`,
    [id, name, username, hash, '', req.user.id, Date.now(), accountCurrency]
  );

  const parts = [];
  if (startBalance > 0) parts.push({ currency: 'ALL', amount: startBalance });
  if (startBalanceEur > 0) parts.push({ currency: 'EUR', amount: startBalanceEur });
  if (parts.length) {
    // lek and euro move in ONE transaction: both happen or none
    await transferBalances({
      actorId: req.user.id, sourceId: req.user.id, targetId: id,
      type: 'AGENT_CREATE_USER_FUND', reference: username,
    }, parts);
  }

  const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
  await logAudit(req.user, 'AGENT_USER_CREATE', id, { username, initialBalance: startBalance, initialBalanceEur: startBalanceEur });
  res.status(201).json({ user: toPublicUser(rows[0]) });
});

router.patch('/users/:id/active', async (req, res) => {
  const { active } = req.body || {};
  if (typeof active !== 'boolean') return res.status(400).json({ error: 'active must be a boolean' });

  const { rows } = await pool.query('SELECT * FROM users WHERE id = $1 AND agent_id = $2', [req.params.id, req.user.id]);
  if (!rows[0]) return res.status(404).json({ error: 'User not found' });

  await pool.query('UPDATE users SET is_active = $1 WHERE id = $2', [active, req.params.id]);
  await logAudit(req.user, active ? 'AGENT_USER_ENABLE' : 'AGENT_USER_DISABLE', req.params.id, { username: rows[0].username });
  res.json({ ok: true });
});

// Delete a user of mine. Refuses if the user still has a non-zero balance
// or any bets on record -- money/history must never silently vanish; the
// agent has to debit the balance to zero and there is no bet-deletion path
// at all, so this can only ever remove a genuinely empty, unused account.
router.delete('/users/:id', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM users WHERE id = $1 AND agent_id = $2', [req.params.id, req.user.id]);
  const user = rows[0];
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (Number(user.balance) !== 0) {
    return res.status(400).json({ error: 'Terheq balancen e userit ne zero para se ta fshish' });
  }
  const { rows: betRows } = await pool.query('SELECT id FROM bets WHERE user_id = $1 LIMIT 1', [req.params.id]);
  if (betRows[0]) {
    return res.status(400).json({ error: 'Ky user ka histori kuponash, nuk mund te fshihet' });
  }
  const result = await deleteUserIfUnused(req.params.id);
  if (!result.ok) {
    return res.status(409).json({ error: deleteBlockedMessage(result.blockers), code: 'USER_HAS_HISTORY', blockers: result.blockers });
  }
  await logAudit(req.user, 'AGENT_USER_DELETE', req.params.id, { username: user.username });
  res.json({ ok: true });
});

// Credit: Agent -> User (moves out of the agent's own balance). `amount` = lek, `amountEur` = euro;
// send either or both and they move together in one transaction.
router.post('/users/:id/credit', async (req, res) => {
  const parts = amountParts(req.body);
  if (!parts || parts.some((p) => p.amount <= 0)) {
    return res.status(400).json({ error: 'amount must be a positive number' });
  }
  const { rows } = await pool.query('SELECT * FROM users WHERE id = $1 AND agent_id = $2', [req.params.id, req.user.id]);
  if (!rows[0]) return res.status(404).json({ error: 'User not found' });
  if (disallowedPart(rows[0].account_currency, parts)) return res.status(400).json({ error: accountCurrencyError(rows[0].account_currency) });

  try {
    await transferBalances({
      actorId: req.user.id, sourceId: req.user.id, targetId: req.params.id,
      type: 'AGENT_TO_USER', reference: rows[0].username,
    }, parts);
    await logAudit(req.user, 'AGENT_USER_CREDIT', req.params.id, { amounts: parts, username: rows[0].username });
    const user = await readWallet(req.params.id);
    const agent = await readWallet(req.user.id);
    res.json({ balance: user.balance, balanceEur: user.balanceEur, agentBalance: agent.balance, agentBalanceEur: agent.balanceEur });
  } catch (err) {
    if (err.message === 'Insufficient balance') return res.status(400).json({ error: 'Insufficient agent balance' });
    throw err;
  }
});

// Debit: User -> Agent (withdraw funds back from a user into the agent's balance). Lek and/or euro.
router.post('/users/:id/debit', async (req, res) => {
  const parts = amountParts(req.body);
  if (!parts || parts.some((p) => p.amount <= 0)) {
    return res.status(400).json({ error: 'amount must be a positive number' });
  }
  const { rows } = await pool.query('SELECT * FROM users WHERE id = $1 AND agent_id = $2', [req.params.id, req.user.id]);
  if (!rows[0]) return res.status(404).json({ error: 'User not found' });
  if (disallowedPart(rows[0].account_currency, parts)) return res.status(400).json({ error: accountCurrencyError(rows[0].account_currency) });

  try {
    await transferBalances({
      actorId: req.user.id, sourceId: req.params.id, targetId: req.user.id,
      type: 'USER_TO_AGENT', reference: rows[0].username,
    }, parts);
    await logAudit(req.user, 'AGENT_USER_DEBIT', req.params.id, { amounts: parts, username: rows[0].username });
    const user = await readWallet(req.params.id);
    const agent = await readWallet(req.user.id);
    res.json({ balance: user.balance, balanceEur: user.balanceEur, agentBalance: agent.balance, agentBalanceEur: agent.balanceEur });
  } catch (err) {
    if (err.message === 'Insufficient balance') return res.status(400).json({ error: 'Insufficient user balance' });
    throw err;
  }
});

// --- MY USERS' TICKETS / PERFORMANCE ---
// Read-only, scoped strictly to users belonging to this agent via a JOIN
// on agent_id — a user_id in the URL/body that belongs to another agent's
// user simply returns no rows, it can never leak another agent's data.

// All tickets of ALL my users, newest first (one list for the "Biletat" tab). Same agent_id scoping as above.
router.get('/tickets', async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 300, 500);
  const { rows: bets } = await pool.query(
    `SELECT b.*, u.name AS user_name, u.username AS user_username FROM bets b JOIN users u ON u.id = b.user_id
      WHERE u.agent_id = $1 ORDER BY b.created_at DESC LIMIT $2`,
    [req.user.id, limit]
  );
  if (bets.length === 0) return res.json({ tickets: [] });
  const { rows: selections } = await pool.query('SELECT * FROM bet_selections WHERE bet_id = ANY($1) ORDER BY id ASC', [bets.map((b) => b.id)]);
  const byBet = new Map();
  for (const sel of selections) {
    if (!byBet.has(sel.bet_id)) byBet.set(sel.bet_id, []);
    byBet.get(sel.bet_id).push({
      matchId: sel.match_id, matchHome: sel.match_home, matchAway: sel.match_away,
      marketId: sel.market_id, marketName: sel.market_name,
      selectionId: sel.selection_id, selectionName: sel.selection_name, odds: sel.odds, status: sel.status,
    });
  }
  res.json({
    tickets: bets.map((b) => ({
      id: b.id, ticketNo: b.ticket_no == null ? null : Number(b.ticket_no), type: b.type, stake: b.stake, totalOdds: b.total_odds,
      potentialReturn: b.potential_return, status: b.status, createdAt: b.created_at,
      currency: b.currency === 'EUR' ? 'EUR' : 'ALL', userName: b.user_name || b.user_username,
      selections: byBet.get(b.id) || [],
    })),
  });
});

router.get('/users/:id/tickets', async (req, res) => {
  const { rows: owned } = await pool.query('SELECT id FROM users WHERE id = $1 AND agent_id = $2', [req.params.id, req.user.id]);
  if (!owned[0]) return res.status(404).json({ error: 'User not found' });

  const { rows: bets } = await pool.query(
    'SELECT * FROM bets WHERE user_id = $1 ORDER BY created_at DESC LIMIT 500',
    [req.params.id]
  );
  if (bets.length === 0) return res.json({ tickets: [] });

  // Pull every selection (match, market, pick, odds, won/lost) for those
  // tickets in one query, then group in JS — this is what lets the Agent
  // actually see WHICH matches a user bet on and whether each leg won or
  // lost, not just the ticket-level stake/status.
  const betIds = bets.map((b) => b.id);
  const { rows: selections } = await pool.query(
    'SELECT * FROM bet_selections WHERE bet_id = ANY($1) ORDER BY id ASC',
    [betIds]
  );
  const selectionsByBet = new Map();
  for (const sel of selections) {
    if (!selectionsByBet.has(sel.bet_id)) selectionsByBet.set(sel.bet_id, []);
    selectionsByBet.get(sel.bet_id).push({
      matchId: sel.match_id, matchHome: sel.match_home, matchAway: sel.match_away,
      marketId: sel.market_id, marketName: sel.market_name,
      selectionId: sel.selection_id, selectionName: sel.selection_name,
      odds: sel.odds, status: sel.status,
    });
  }

  res.json({
    tickets: bets.map((b) => ({
      id: b.id, ticketNo: b.ticket_no == null ? null : Number(b.ticket_no), type: b.type, stake: b.stake, totalOdds: b.total_odds,
      potentialReturn: b.potential_return, status: b.status, createdAt: b.created_at,
      currency: b.currency === 'EUR' ? 'EUR' : 'ALL',
      selections: selectionsByBet.get(b.id) || [],
    })),
  });
});

// Summary performance per user (turnover, wins, losses, pending) — powers
// the "My Users" table (Balance/Tickets/Turnover/Wins/Losses/Pending/Net).
router.get('/performance', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.username, u.balance, u.is_active,
            COALESCE(COUNT(b.id), 0)::int AS tickets,
            ${MONEY_SUMS}
     FROM users u
     LEFT JOIN bets b ON b.user_id = u.id AND b.status <> 'CANCELLED'
     WHERE u.agent_id = $1
     GROUP BY u.id
     ORDER BY u.created_at DESC`,
    [req.user.id]
  );
  res.json({ users: rows });
});

// Pure, independently-testable month-boundary calculation — the part most
// likely to have an off-by-one bug (December rollover, month padding).
// Exported so tests/agent.test.js can verify it directly without spinning
// up Express or a DB.
export function monthRange(monthParam) {
  const valid = typeof monthParam === 'string' && /^\d{4}-\d{2}$/.test(monthParam);
  const now = new Date();
  const [year, month] = valid
    ? monthParam.split('-').map(Number)
    : [now.getUTCFullYear(), now.getUTCMonth() + 1];

  const rangeStart = Date.UTC(year, month - 1, 1);
  const rangeEnd = Date.UTC(month === 12 ? year + 1 : year, month === 12 ? 0 : month, 1);
  return { year, month, rangeStart, rangeEnd, label: `${year}-${String(month).padStart(2, '0')}` };
}

// Monthly summary across ALL of this agent's users combined, plus a
// per-user breakdown for the same month (spec: "AGENT MONTHLY SUMMARY" +
// "User Breakdown"). `month` is 'YYYY-MM'; defaults to the current month.
router.get('/reports/monthly', async (req, res) => {
  const { year, month, rangeStart, rangeEnd, label } = monthRange(req.query.month);

  const { rows: totalsRows } = await pool.query(
    `SELECT (COUNT(DISTINCT u.id) FILTER (WHERE u.id <> $1))::int AS total_users,
            COALESCE(COUNT(b.id), 0)::int AS total_tickets,
            ${MONEY_SUMS}
     FROM users u
     LEFT JOIN bets b ON b.user_id = u.id AND b.status <> 'CANCELLED' AND b.created_at >= $2 AND b.created_at < $3
     WHERE (u.agent_id = $1 OR u.id = $1)`, // the agent's own tickets count too (his own account is a player of his)
    [req.user.id, rangeStart, rangeEnd]
  );

  const { rows: perUser } = await pool.query(
    `SELECT u.id, u.name, u.username,
            COALESCE(COUNT(b.id), 0)::int AS tickets,
            ${MONEY_SUMS}
     FROM users u
     LEFT JOIN bets b ON b.user_id = u.id AND b.status <> 'CANCELLED' AND b.created_at >= $2 AND b.created_at < $3
     WHERE (u.agent_id = $1 OR u.id = $1)
     GROUP BY u.id
     ORDER BY turnover DESC`,
    [req.user.id, rangeStart, rangeEnd]
  );

  const t = totalsRows[0];
  const netResult = Number(t.losses) - Number(t.wins);
  const netResultEur = Number(t.losses_eur) - Number(t.wins_eur);
  const self = await loadSelf(req);
  const commissionRate = Number(self?.commission_rate) || 0;
  res.json({
    month: label,
    totals: {
      totalUsers: t.total_users, totalTickets: t.total_tickets, turnover: t.turnover,
      wins: t.wins, losses: t.losses, pending: t.pending,
      turnoverEur: t.turnover_eur, winsEur: t.wins_eur, lossesEur: t.losses_eur, pendingEur: t.pending_eur,
      netResult, netResultEur,
    },
    // Same commission model as the Owner's per-agent report
    // (admin.js /reports/monthly): a percentage of this agent's users' net
    // gaming result for the month, informational only (accrues only when
    // the house won overall this month).
    commissionRate,
    commissionOwed: netResult > 0 ? Number((netResult * commissionRate / 100).toFixed(2)) : 0,
    commissionOwedEur: netResultEur > 0 ? Number((netResultEur * commissionRate / 100).toFixed(2)) : 0,
    users: perUser,
  });
});

// The agent's own commission: one row (himself) with the commission each of his players generated.
router.get('/reports/commission', async (req, res) => {
  const { rangeStart, rangeEnd, label, from = null, to = null } = reportRange(req.query, monthRange);
  const self = await loadSelf(req);
  const { rows: players } = await pool.query(
    `SELECT id, name, username, role, is_active, admin_id, agent_id FROM users WHERE role = 'USER' AND agent_id = $1 ORDER BY name`,
    [req.user.id]
  );
  const metrics = await userMetrics(pool, { rangeStart, rangeEnd, agentId: req.user.id });
  const me = { id: req.user.id, name: self?.name ?? '', username: self?.username ?? '', is_active: true, admin_id: self?.admin_id ?? null, agent_id: null };
  const report = buildCommissionReport({ admins: [{ id: me.admin_id, name: '', username: '' }], agents: [me], users: players, metrics });
  res.json({ month: label, from, to, ...report });
});

// Bets and casino of every player of this agent, kept apart (the credit is the same). Report only: no commission on it.
router.get('/reports/results', async (req, res) => {
  const { rangeStart, rangeEnd, label, from = null, to = null } = reportRange(req.query, monthRange);
  const { rows: people } = await pool.query(
    `SELECT id, name, username, role, agent_id, is_active FROM users WHERE (role = 'USER' AND agent_id = $1) OR id = $1 ORDER BY (id = $1) DESC, name`, [req.user.id]); // the agent himself plays too
  const provider = providerParam(req.query.provider);
  const showCasino = await canSeeResults(req.user.role, provider);
  const { rows, totals, casinoVisible, casinoFrom } = await resultsReport(pool, { rangeStart, rangeEnd, agentId: req.user.id, people, showCasino, provider });
  res.json({ month: label, from, to, casinoVisible, casinoFrom, rows, totals });
});

// The commission added to this agent's credit every night (and any taken back for a ticket cancelled later).
router.get('/commission-credits', async (req, res) => {
  res.json({ items: await agentCommissionHistory(req.user.id, { limit: req.query.limit }) });
});

export default router;
