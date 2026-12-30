import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';

// SUPER_ADMIN: above the admin. Gives credit to admins (an admin never to an admin, not even to
// himself), creates / deletes admins, erases any ticket.

const mocks = vi.hoisted(() => {
  const users = new Map();
  const bets = new Map();
  const calls = { transfers: [], queries: [], audit: [], report: [], cancellations: [] };
  const legs = new Map(); // bet id -> leg statuses
  const kv = new Map();
  function reset() {
    users.clear(); bets.clear(); kv.clear(); calls.transfers = []; calls.queries = []; calls.audit = []; calls.report = []; calls.cancellations = []; legs.clear();
    users.set('super-1', { id: 'super-1', username: 'boss', role: 'SUPER_ADMIN', is_active: true, balance: 0 });
    users.set('admin-1', { id: 'admin-1', username: 'admin1', role: 'ADMIN', is_active: true, balance: 100 });
    users.set('admin-2', { id: 'admin-2', username: 'admin2', role: 'ADMIN', is_active: true, balance: 100 });
    users.set('agent-1', { id: 'agent-1', username: 'agent1', role: 'AGENT', is_active: true, balance: 50, admin_id: 'admin-1' });
    users.set('user-1', { id: 'user-1', username: 'user1', role: 'USER', is_active: true, balance: 10, agent_id: 'agent-1', admin_id: 'admin-1' });
    users.set('agent-2', { id: 'agent-2', username: 'agent2', role: 'AGENT', is_active: true, balance: 50, admin_id: 'admin-2' });
    users.set('user-2', { id: 'user-2', username: 'user2', role: 'USER', is_active: true, balance: 10, agent_id: 'agent-2', admin_id: 'admin-2' });
    bets.set('bet-pending', { id: 'bet-pending', user_id: 'user-1', stake: 10, potential_return: 30, status: 'PENDING' });
    bets.set('bet-won', { id: 'bet-won', user_id: 'user-1', stake: 10, potential_return: 30, status: 'WON' });
    bets.set('bet-void', { id: 'bet-void', user_id: 'user-1', stake: 10, potential_return: 30, status: 'VOID' });
  }
  reset();
  async function query(sql, params = []) {
    const s = String(sql).replace(/\s+/g, ' ').trim();
    calls.queries.push(s);
    // --- reports ---
    const zeros = { tickets: 0, turnover: '0', wins: '0', losses: '0', pending: '0', won_tickets: 0, lost_tickets: 0, pending_tickets: 0 };
    if (s.startsWith("SELECT (SELECT COUNT(*)::int FROM users a WHERE a.role = 'AGENT'")) { calls.report.push({ q: 'monthly', params }); return { rows: [{ total_agents: 1, total_users: 2, tickets: 5, turnover: '100', wins: '30', losses: '60', pending: '10', won_tickets: 2, lost_tickets: 2, pending_tickets: 1 }] }; }
    if (s.startsWith('SELECT a.id, a.name, a.username, a.commission_rate,')) return { rows: [] };
    if (s.startsWith('SELECT COUNT(DISTINCT u.id)::int AS total_users,')) return { rows: [{ total_users: 0, ...zeros }] };
    if (s.startsWith('SELECT a.id, a.name, a.username, a.balance,')) return { rows: [{ id: 'admin-1', name: 'A1', username: 'admin1', balance: '40', agents: 1, users: 2, tickets: 5, turnover: '100', wins: '30', losses: '60', pending: '10', won_tickets: 2, lost_tickets: 2, pending_tickets: 1 }] };
    if (s.startsWith('SELECT COUNT(DISTINCT u.id)::int AS users,')) return { rows: [{ users: 0, ...zeros }] };
    if (s.startsWith('SELECT * FROM bets WHERE ($3::text IS NULL')) { calls.report.push({ q: 'bets', params }); return { rows: [] }; }
    if (s.startsWith('SELECT COUNT(*)::int AS count FROM bets WHERE')) return { rows: [{ count: 0 }] };
    // --- ownership (users.admin_id): who may see / manage which row ---
    if (s.startsWith('SELECT * FROM users WHERE ($3::text IS NULL OR admin_id = $3 OR id = $3)')) return { rows: [...users.values()].filter((u) => params[2] == null || u.admin_id === params[2] || u.id === params[2]) };
    if (s.startsWith('SELECT COUNT(*)::int AS count FROM users WHERE ($1::text IS NULL OR admin_id = $1 OR id = $1)')) return { rows: [{ count: [...users.values()].filter((u) => params[0] == null || u.admin_id === params[0] || u.id === params[0]).length }] };
    if (s.startsWith("SELECT id, admin_id FROM users WHERE id = $1 AND role = 'AGENT'")) { const r = users.get(params[0]); return { rows: r?.role === 'AGENT' ? [{ id: r.id, admin_id: r.admin_id ?? null }] : [] }; }
    if (s.startsWith("SELECT id, username FROM users WHERE id = $1 AND role = 'AGENT'")) { const r = users.get(params[0]); return { rows: r?.role === 'AGENT' ? [{ id: r.id, username: r.username }] : [] }; }
    if (s.startsWith("SELECT id FROM users WHERE id = $1 AND role = 'ADMIN'")) { const r = users.get(params[0]); return { rows: r?.role === 'ADMIN' ? [{ id: r.id }] : [] }; }
    if (s.startsWith('SELECT id, role, admin_id FROM users WHERE id = $1')) { const r = users.get(params[0]); return { rows: r ? [{ id: r.id, role: r.role, admin_id: r.admin_id ?? null }] : [] }; }
    if (s.startsWith('SELECT admin_id FROM users WHERE id = $1')) { const r = users.get(params[0]); return { rows: r ? [{ admin_id: r.admin_id ?? null }] : [] }; }
    if (s.startsWith('UPDATE users SET admin_id = NULL WHERE admin_id = $1')) { for (const u of users.values()) if (u.admin_id === params[0]) u.admin_id = null; return { rows: [] }; }
    if (s.startsWith('UPDATE users SET admin_id = $1 WHERE id = $2 OR agent_id = $2')) { let n = 0; for (const u of users.values()) if (u.id === params[1] || u.agent_id === params[1]) { u.admin_id = params[0]; n++; } return { rows: [], rowCount: n }; }
    if (s.startsWith('SELECT id, role, is_active, admin_id FROM users WHERE id = $1')) { const r = users.get(params[0]); return { rows: r ? [r] : [] }; }
    if (s.startsWith('SELECT * FROM users WHERE id = $1 AND role = \'ADMIN\'')) { const r = users.get(params[0]); return { rows: r?.role === 'ADMIN' ? [r] : [] }; }
    if (s.startsWith('SELECT * FROM users WHERE id = $1') || s.startsWith('SELECT id, role FROM users WHERE id = $1')) { const r = users.get(params[0]); return { rows: r ? [r] : [] }; }
    if (s.startsWith('SELECT id FROM users WHERE username = $1')) { const r = [...users.values()].find((u) => u.username === params[0]); return { rows: r ? [{ id: r.id }] : [] }; }
    if (s.startsWith('UPDATE users SET balance = balance + $1, balance_eur = balance_eur + $2 WHERE id = $3')) { users.get(params[2]).balance += params[0]; users.get(params[2]).balance_eur = (users.get(params[2]).balance_eur || 0) + params[1]; return { rows: [] }; }
    if (s.startsWith('UPDATE users SET balance = balance + $1 WHERE id = $2')) { users.get(params[1]).balance += params[0]; return { rows: [] }; }
    if (s.startsWith('INSERT INTO users')) { users.set(params[0], { id: params[0], name: params[1], username: params[2], role: 'ADMIN', is_active: true, balance: params[4] }); return { rows: [] }; }
    if (s.startsWith('SELECT value FROM kv_store WHERE key = $1')) return { rows: kv.has(params[0]) ? [{ value: kv.get(params[0]) }] : [] };
    if (s.startsWith('INSERT INTO kv_store')) { kv.set(params[0], params[1]); return { rows: [] }; }
    if (s.startsWith('SELECT COUNT(b.id)::int AS tickets, COALESCE(SUM(b.stake) FILTER (WHERE b.currency')) return { rows: [{ tickets: 9, turnover: '0', wins: '30', losses: '100', pending: '0', turnover_eur: '0', wins_eur: '5', losses_eur: '20', pending_eur: '0', won_tickets: 3, lost_tickets: 4, pending_tickets: 2 }] };
    if (s.startsWith("SELECT currency, COALESCE(SUM(stake) FILTER (WHERE status = 'PENDING')")) return { rows: [
      { currency: 'ALL', pending_stake: '50', liability: '200', open_bets: 2, settled_stake: '500', paid_out: '350' },
      { currency: 'EUR', pending_stake: '10', liability: '40', open_bets: 1, settled_stake: '100', paid_out: '60' },
    ] };
    if (s.startsWith('SELECT id, name, username, role, is_active AS "isActive"')) return { rows: [...users.values()].map((u) => ({ id: u.id, name: u.username, username: u.username, role: u.role, isActive: true, adminId: u.admin_id ?? null, agentId: u.agent_id ?? null, balance: u.balance, balanceEur: u.balance_eur ?? 0 })) };
    if (s.startsWith("SELECT id, username, role, admin_id, agent_id FROM users WHERE id = $1 AND role IN ('AGENT','USER')")) { const r = users.get(params[0]); return { rows: r && (r.role === 'AGENT' || r.role === 'USER') ? [{ id: r.id, username: r.username, role: r.role, admin_id: r.admin_id ?? null, agent_id: r.agent_id ?? null }] : [] }; }
    if (s.startsWith("SELECT admin_id FROM users WHERE id = $1 AND role = 'AGENT'")) { const r = users.get(params[0]); return { rows: r?.role === 'AGENT' ? [{ admin_id: r.admin_id ?? null }] : [] }; }
    if (s.startsWith('UPDATE users SET admin_id = $1, agent_id = $2 WHERE id = $3')) { const u = users.get(params[2]); u.admin_id = params[0]; u.agent_id = params[1]; return { rows: [], rowCount: 1 }; }
    if (s.startsWith('SELECT id, role, admin_id, balance, balance_eur, account_currency FROM users WHERE id = $1')) { const r = users.get(params[0]); return { rows: r ? [{ id: r.id, role: r.role, admin_id: r.admin_id ?? null, balance: r.balance ?? 0, balance_eur: r.balance_eur ?? 0, account_currency: r.account_currency || 'BOTH' }] : [] }; }
    if (s.startsWith('UPDATE users SET account_currency = $1 WHERE id = $2')) { users.get(params[1]).account_currency = params[0]; return { rows: [] }; }
    if (s.startsWith('SELECT COUNT(*)::int AS c FROM users')) return { rows: [{ c: users.size }] };
    if (s.startsWith('SELECT * FROM bets WHERE id = $1')) { const b = bets.get(params[0]); return { rows: b ? [b] : [] }; }
    if (s.startsWith("UPDATE bets SET status = 'CANCELLED' WHERE id = $1")) { bets.get(params[0]).status = 'CANCELLED'; return { rows: [] }; }
    if (s.includes("type IN ('ADMIN_PAYS_WIN', 'ADMIN_WIN_REVERSAL')")) return { rows: [] }; // a win that cost no admin anything
    if (s.startsWith('DELETE FROM bets WHERE id = $1')) { bets.delete(params[0]); return { rows: [] }; }
    if (s.startsWith('SELECT * FROM bet_selections WHERE bet_id = $1 ORDER BY id')) return { rows: (legs.get(params[0]) || []).map((status, i) => ({ id: i + 1, bet_id: params[0], status })) };
    if (s.startsWith('SELECT status FROM bet_selections WHERE bet_id = $1')) return { rows: (legs.get(params[0]) || []).map((status) => ({ status })) };
    if (s.startsWith('INSERT INTO ticket_cancellations')) { calls.cancellations.push({ id: calls.cancellations.length + 1, bet_id: params[0], user_id: params[2], currency: params[8], actor_id: params[4], actor_role: params[6], status_before: params[9], decided_legs: params[10], balance_change: params[11], reason: params[12], seen_at: params[14], snapshot: params[15], restored_at: null }); return { rows: [] }; }
    if (s.startsWith('SELECT c.id, c.bet_id AS "betId"')) return { rows: calls.cancellations.map((c) => ({ id: c.id, betId: c.bet_id, ticketNo: null, userId: c.user_id, playerUsername: 'u', ownerAdminId: null, actorId: c.actor_id, actorUsername: 'a', actorRole: c.actor_role, stake: '10', currency: c.currency, statusBefore: c.status_before, decidedLegs: c.decided_legs, balanceChange: c.balance_change, reason: c.reason, createdAt: '1', seenAt: c.seen_at, canRestore: Boolean(c.snapshot) && c.restored_at == null && (c.status_before || '') !== 'WON', restoredAt: c.restored_at })) };
    if (s.startsWith('SELECT * FROM ticket_cancellations WHERE id = $1 FOR UPDATE')) { const c = calls.cancellations.find((x) => String(x.id) === String(params[0])); return { rows: c ? [c] : [] }; }
    if (s.startsWith('SELECT 1 FROM bets WHERE id = $1 OR')) return { rows: bets.has(params[0]) ? [{}] : [] };
    if (s.startsWith('UPDATE users SET balance = balance - $1 WHERE id = $2')) { users.get(params[1]).balance -= params[0]; return { rows: [] }; }
    if (s.startsWith('INSERT INTO bets SELECT')) { const b = JSON.parse(params[0]); bets.set(b.id, b); return { rows: [] }; }
    if (s.startsWith('INSERT INTO bet_selections SELECT')) { const l = JSON.parse(params[0]); legs.set(l[0].bet_id, l.map((x) => x.status)); return { rows: [] }; }
    if (s.startsWith('UPDATE ticket_cancellations SET restored_at')) { const c = calls.cancellations.find((x) => String(x.id) === String(params[0])); c.restored_at = params[1]; return { rows: [] }; }
    if (s.startsWith('SELECT COUNT(*)::int AS n FROM ticket_cancellations WHERE seen_at IS NULL')) return { rows: [{ n: calls.cancellations.filter((c) => c.seen_at == null).length }] };
    if (s.startsWith('UPDATE ticket_cancellations SET seen_at')) { for (const c of calls.cancellations) if (c.seen_at == null) c.seen_at = params[0]; return { rows: [] }; }
    if (s.startsWith('SELECT * FROM users ORDER BY created_at')) return { rows: [...users.values()] };
    if (s.startsWith('SELECT COUNT(*)::int AS count FROM users')) return { rows: [{ count: users.size }] };
    if (s.startsWith('INSERT INTO audit_log')) { calls.audit.push({ actor_id: params[0], action: params[2] }); return { rows: [] }; }
    if (s.startsWith('SELECT * FROM audit_log ORDER BY')) return { rows: calls.audit };
    if (s === 'BEGIN' || s === 'COMMIT' || s === 'ROLLBACK' || s.startsWith('DELETE FROM bet_selections')) return { rows: [] };
    throw new Error('unmocked query: ' + s);
  }
  const client = { query, release() {} };
  const pool = { query, connect: async () => client };
  return { users, bets, kv, calls, legs, reset, pool };
});

vi.mock('../server/db.js', () => ({ default: mocks.pool, pool: mocks.pool }));
vi.mock('../server/ledger.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    // pure helpers stay real; only the database-touching functions are replaced
    amountParts: actual.amountParts,
    walletColumn: actual.walletColumn,
    normalizeCurrency: actual.normalizeCurrency,
    normalizeAccountCurrency: actual.normalizeAccountCurrency,
    disallowedPart: actual.disallowedPart,
    accountCurrencyError: actual.accountCurrencyError,
    transferBalance: async (args) => { mocks.calls.transfers.push(args); return { sourceAfter: null, targetAfter: 100 + args.amount }; },
    transferBalances: async (base, parts) => {
      const out = {};
      for (const p of parts) { mocks.calls.transfers.push({ ...base, amount: p.amount, currency: p.currency }); out[p.currency] = { sourceAfter: null, targetAfter: 100 + p.amount }; }
      return out;
    },
    readWallet: async () => ({ balance: 100, balanceEur: 0 }),
  };
});
vi.mock('../server/userDeletion.js', () => ({
  deleteUserIfUnused: async (id) => { mocks.users.delete(id); return { ok: true }; },
  forceDeleteUser: async (id) => { mocks.users.delete(id); },
  deleteBlockedMessage: () => 'blocked',
}));

const { JWT_SECRET } = await import('../server/routes/auth.js');
const adminRouter = (await import('../server/routes/admin.js')).default;
const { betBalanceReversal } = await import('../server/routes/admin.js');

const sign = (id, role) => jwt.sign({ id, username: id, role }, JWT_SECRET, { expiresIn: '7d' });
let server; let baseUrl;
beforeEach(async () => {
  mocks.reset();
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRouter);
  await new Promise((resolve) => { server = app.listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
afterEach(async () => { await new Promise((resolve) => server.close(resolve)); });

const call = (method, path, as, body) => fetch(baseUrl + '/api/admin' + path, {
  method, headers: { authorization: 'Bearer ' + sign(...as), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
});
const SUPER = ['super-1', 'SUPER_ADMIN'];
const ADMIN = ['admin-1', 'ADMIN'];

describe('access', () => {
  it('the super admin can use every admin route; an agent and a user cannot', async () => {
    expect((await call('GET', '/users', SUPER)).status).toBe(200);
    expect((await call('GET', '/users', ADMIN)).status).toBe(200);
    expect((await call('GET', '/users', ['agent-1', 'AGENT'])).status).toBe(403);
    expect((await call('GET', '/users', ['user-1', 'USER'])).status).toBe(403);
  });
});

describe('visibility', () => {
  it('a normal admin never sees the super admin account; the super admin sees everyone', async () => {
    const asAdmin = (await (await call('GET', '/users', ADMIN)).json()).users.map((u) => u.id);
    expect(asAdmin).not.toContain('super-1');
    expect(asAdmin).toContain('admin-1');
    const asSuper = (await (await call('GET', '/users', SUPER)).json()).users.map((u) => u.id);
    expect(asSuper).toContain('super-1');
  });
});

describe('every admin owns his own agents and users', () => {
  it('a normal admin sees himself, his agents and their users, nobody else; the super admin sees everyone', async () => {
    const ids = async (as) => (await (await call('GET', '/users', as)).json()).users.map((u) => u.id).sort();
    expect(await ids(ADMIN)).toEqual(['admin-1', 'agent-1', 'user-1']);
    expect(await ids(['admin-2', 'ADMIN'])).toEqual(['admin-2', 'agent-2', 'user-2']);
    const all = await ids(SUPER);
    for (const id of ['super-1', 'admin-1', 'admin-2', 'agent-1', 'agent-2', 'user-1', 'user-2']) expect(all).toContain(id);
  });
  it('an admin cannot touch another admin\'s agent, user or ticket (404), but can touch his own', async () => {
    expect((await call('POST', '/agents/agent-2/credit', ADMIN, { amount: 5 })).status).toBe(404);
    expect((await call('POST', '/agents/agent-2/debit', ADMIN, { amount: 5 })).status).toBe(404);
    expect((await call('PATCH', '/agents/agent-2/commission', ADMIN, { commissionRate: 5 })).status).toBe(404);
    expect((await call('GET', '/agents/agent-2/performance', ADMIN)).status).toBe(404);
    expect((await call('POST', '/users/user-2/credit', ADMIN, { amount: 5 })).status).toBe(404);
    expect((await call('POST', '/users/user-2/reset-password', ADMIN, { password: 'newpass1' })).status).toBe(404);
    expect((await call('DELETE', '/users/user-2', ADMIN)).status).toBe(404);
    mocks.bets.set('bet-other', { id: 'bet-other', user_id: 'user-2', stake: 5, potential_return: 10, status: 'PENDING' });
    expect((await call('POST', '/bets/bet-other/cancel', ADMIN, { reason: 'proves' })).status).toBe(404);
    expect(mocks.bets.has('bet-other')).toBe(true);
    expect((await call('POST', '/users/user-1/credit', ADMIN, { amount: 5 })).status).toBe(200); // his own
  });
  it('only the super admin hands an agent (with his users) over to another admin', async () => {
    expect((await call('PATCH', '/agents/agent-1/admin', ADMIN, { adminId: 'admin-2' })).status).toBe(403);
    expect((await call('PATCH', '/agents/agent-1/admin', SUPER, { adminId: 'user-1' })).status).toBe(400); // not an admin
    expect((await call('PATCH', '/agents/agent-1/admin', SUPER, { adminId: 'admin-2' })).status).toBe(200);
    const ids = async (as) => (await (await call('GET', '/users', as)).json()).users.map((u) => u.id).sort();
    expect(await ids(['admin-2', 'ADMIN'])).toEqual(['admin-2', 'agent-1', 'agent-2', 'user-1', 'user-2']);
    expect(await ids(ADMIN)).toEqual(['admin-1']);
    expect((await call('PATCH', '/agents/agent-1/admin', SUPER, { adminId: null })).status).toBe(200); // unowned again
    expect(await ids(['admin-2', 'ADMIN'])).toEqual(['admin-2', 'agent-2', 'user-2']);
  });
});

describe('what each admin did (super admin) and what an admin sees of his own people', () => {
  it('the per-admin report is the super admin\'s alone and nets losses minus wins', async () => {
    expect((await call('GET', '/reports/admins', ADMIN)).status).toBe(403);
    const res = await call('GET', '/reports/admins', SUPER);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.admins).toHaveLength(1);
    expect(body.admins[0]).toMatchObject({ id: 'admin-1', tickets: 5, won_tickets: 2, lost_tickets: 2, turnover: '100', netResult: 30 }); // 60 lost - 30 won
    expect(body.unowned).toMatchObject({ users: 0, netResult: 0 });
  });
  it('the monthly report is limited to the admin\'s own people and counts won / lost tickets', async () => {
    const asAdmin = await (await call('GET', '/reports/monthly', ADMIN)).json();
    expect(mocks.calls.report.find((r) => r.q === 'monthly').params[2]).toBe('admin-1');
    expect(asAdmin.totals).toMatchObject({ totalTickets: 5, wonTickets: 2, lostTickets: 2, pendingTickets: 1, netResult: 30 });
    mocks.calls.report = [];
    await call('GET', '/reports/monthly', SUPER);
    expect(mocks.calls.report.find((r) => r.q === 'monthly').params[2]).toBeNull();
  });
  it('tickets: an admin always gets his own people\'s; only the super admin can ask for one admin\'s (?adminId)', async () => {
    await call('GET', '/bets?adminId=admin-2', ADMIN);
    expect(mocks.calls.report.find((r) => r.q === 'bets').params[2]).toBe('admin-1'); // the query parameter is ignored for him
    mocks.calls.report = [];
    await call('GET', '/bets?adminId=admin-2', SUPER);
    expect(mocks.calls.report.find((r) => r.q === 'bets').params[2]).toBe('admin-2');
    mocks.calls.report = [];
    await call('GET', '/bets', SUPER);
    expect(mocks.calls.report.find((r) => r.q === 'bets').params[2]).toBeNull(); // everything
  });
});

describe('credit', () => {
  it('an admin gives credit to a user, but never to an admin or to himself', async () => {
    expect((await call('POST', '/users/user-1/credit', ADMIN, { amount: 25 })).status).toBe(200);
    expect(mocks.calls.transfers).toEqual([expect.objectContaining({ sourceId: 'admin-1', targetId: 'user-1', amount: 25, type: 'ADMIN_TO_USER' })]);
    expect((await call('POST', '/users/admin-1/credit', ADMIN, { amount: 25 })).status).toBe(403); // himself
    expect((await call('POST', '/users/admin-2/credit', ADMIN, { amount: 25 })).status).toBe(403); // another admin
    expect((await call('POST', '/users/super-1/credit', ADMIN, { amount: 25 })).status).toBe(403);
    expect(mocks.users.get('admin-1').balance).toBe(100);
  });
  it('the super admin gives credit to an admin (ledger SUPER_TO_ADMIN), an admin cannot use that route', async () => {
    const ok = await call('POST', '/admins/admin-1/credit', SUPER, { amount: 500 });
    expect(ok.status).toBe(200);
    expect(mocks.calls.transfers).toEqual([expect.objectContaining({ actorId: 'super-1', sourceId: null, targetId: 'admin-1', amount: 500, type: 'SUPER_TO_ADMIN' })]);
    expect((await call('POST', '/admins/admin-1/credit', ADMIN, { amount: 500 })).status).toBe(403);
    expect((await call('POST', '/admins/user-1/credit', SUPER, { amount: 5 })).status).toBe(404); // only admin accounts
    expect((await call('POST', '/admins/admin-1/credit', SUPER, { amount: -5 })).status).toBe(400);
  });
  it('the super admin takes credit back from an admin; an admin cannot', async () => {
    expect((await call('POST', '/admins/admin-1/debit', SUPER, { amount: 40 })).status).toBe(200);
    expect(mocks.calls.transfers).toEqual([expect.objectContaining({ sourceId: 'admin-1', targetId: 'super-1', amount: 40, type: 'ADMIN_TO_SUPER' })]);
    expect((await call('POST', '/admins/admin-1/debit', ADMIN, { amount: 40 })).status).toBe(403);
    expect((await call('POST', '/admins/admin-1/debit', SUPER, { amount: -5 })).status).toBe(400);
  });
  it('the super admin can also use the generic credit on anyone', async () => {
    expect((await call('POST', '/users/admin-1/credit', SUPER, { amount: 10 })).status).toBe(200);
    expect(mocks.users.get('admin-1').balance).toBe(110);
  });
});

describe('admin accounts', () => {
  it('only the super admin creates admins', async () => {
    const body = { name: 'New', username: 'newadmin', password: 'secret1', balance: 0 };
    expect((await call('POST', '/admins', ADMIN, body)).status).toBe(403);
    const res = await call('POST', '/admins', SUPER, body);
    expect(res.status).toBe(201);
    expect((await res.json()).admin.username).toBe('newadmin');
    expect((await call('POST', '/admins', SUPER, body)).status).toBe(409); // username taken
    expect((await call('POST', '/admins', SUPER, { ...body, username: 'x', password: '123' })).status).toBe(400);
  });
  it('only the super admin deletes an admin; nobody deletes a super admin or himself', async () => {
    expect((await call('DELETE', '/users/admin-2', ADMIN)).status).toBe(404); // another admin's account is not even visible to him
    expect((await call('DELETE', '/users/admin-2/force', ADMIN)).status).toBe(404);
    expect((await call('DELETE', '/users/admin-1', ADMIN)).status).toBe(404); // himself: not one of "his" rows, and an admin is never deleted by an admin
    expect((await call('DELETE', '/users/admin-1', SUPER)).status).toBe(200);
    expect((await call('DELETE', '/users/super-1', SUPER)).status).toBe(400);
    expect((await call('DELETE', '/users/user-1', ['admin-2', 'ADMIN'])).status).toBe(404); // another admin's user
    expect((await call('DELETE', '/users/user-2', ['admin-2', 'ADMIN'])).status).toBe(200); // his own user
  });
  it('an admin cannot reset another admin\'s password', async () => {
    expect((await call('POST', '/users/admin-2/reset-password', ADMIN, { password: 'newpass1' })).status).toBe(403);
  });
});

describe('erasing tickets', () => {
  it('betBalanceReversal puts the money back as if the ticket had never existed', () => {
    expect(betBalanceReversal({ status: 'PENDING', stake: 10, potential_return: 30 })).toBe(10);
    expect(betBalanceReversal({ status: 'LOST', stake: 10, potential_return: 30 })).toBe(10);
    expect(betBalanceReversal({ status: 'WON', stake: 10, potential_return: 30 })).toBe(-20);
    expect(betBalanceReversal({ status: 'VOID', stake: 10, potential_return: 30 })).toBe(0);
  });
  it('only the super admin erases a ticket (any status), adjusting the balance by default', async () => {
    expect((await call('DELETE', '/bets/bet-pending', ADMIN)).status).toBe(403);
    const res = await call('DELETE', '/bets/bet-pending', SUPER); // an open ticket: its stake goes back
    expect(res.status).toBe(200);
    expect((await res.json()).balanceChange).toBe(10);
    expect(mocks.bets.has('bet-pending')).toBe(false);
    expect(mocks.users.get('user-1').balance).toBe(20);
    expect((await call('DELETE', '/bets/bet-won', SUPER)).status).toBe(200);
    expect(mocks.users.get('user-1').balance).toBe(0); // -20 winnings taken back
    expect((await call('DELETE', '/bets/bet-void', SUPER)).status).toBe(200);
    expect((await call('DELETE', '/bets/nope', SUPER)).status).toBe(404);
  });
  it('?adjust=0 erases the ticket and leaves the balances alone', async () => {
    const res = await call('DELETE', '/bets/bet-pending?adjust=0', SUPER);
    expect((await res.json()).balanceChange).toBe(0);
    expect(mocks.users.get('user-1').balance).toBe(10);
    expect(mocks.bets.has('bet-pending')).toBe(false);
  });
});

describe('creating the super admin (env / command line)', () => {
  it('creates it when missing, leaves an existing one alone on boot, and promotes + resets on the command line', async () => {
    const { ensureSuperAdmin } = await import('../server/superAdmin.js');
    const rows = [];
    const fake = { query: async (sql, p) => {
      if (sql.startsWith('SELECT id, role FROM users WHERE username')) return { rows: rows.filter((r) => r.username === p[0]).map((r) => ({ id: r.id, role: r.role })) };
      if (sql.startsWith('INSERT INTO users')) { rows.push({ id: p[0], username: p[2], hash: p[3], role: p[4] }); return { rows: [] }; }
      if (sql.startsWith('UPDATE users SET role')) { const r = rows.find((x) => x.id === p[2]); r.role = p[0]; r.hash = p[1]; return { rows: [] }; }
      throw new Error('unmocked ' + sql);
    } };
    expect(await ensureSuperAdmin(fake, {})).toEqual({ status: 'skipped' });
    await expect(ensureSuperAdmin(fake, { username: 'boss', password: '123' })).rejects.toThrow(/at least 6/);
    expect((await ensureSuperAdmin(fake, { username: 'boss', password: 'secret1' })).status).toBe('created');
    expect(rows[0].role).toBe('SUPER_ADMIN');
    const firstHash = rows[0].hash;
    expect((await ensureSuperAdmin(fake, { username: 'boss', password: 'other-pass' })).status).toBe('exists');
    expect(rows[0].hash).toBe(firstHash); // not overwritten on boot
    rows.push({ id: 'a', username: 'old-admin', hash: 'x', role: 'ADMIN' });
    expect((await ensureSuperAdmin(fake, { username: 'old-admin', password: 'secret1' })).status).toBe('username-taken');
    expect((await ensureSuperAdmin(fake, { username: 'old-admin', password: 'secret1', onlyIfMissing: false })).status).toBe('updated');
    expect(rows[1].role).toBe('SUPER_ADMIN');
  });
});


describe('markets and settlement tools are the super admin\'s', () => {
  const PATHS = [
    ['GET', '/market-coverage'], ['GET', '/pending-legs'], ['POST', '/legs/settle'], ['PATCH', '/bet-selections/1'],
    ['POST', '/matches/m1/settle'], ['GET', '/risk/exposure'], ['GET', '/london365/status'], ['POST', '/london365/import'],
    ['GET', '/unmapped-vc'], ['GET', '/corner-diagnose'], ['GET', '/recent-errors'], ['GET', '/vc-codes'],
    ['GET', '/provider-labels'], ['GET', '/feed-keys'], ['GET', '/settle-diagnose'], ['POST', '/bets/settle-stuck'],
  ];
  it('a normal admin gets 403 on every one of them, an agent and a user too', async () => {
    for (const [m, path] of PATHS) {
      const body = m === 'GET' ? undefined : {};
      expect((await call(m, path, ADMIN, body)).status, m + ' ' + path).toBe(403);
      expect((await call(m, path, ['agent-1', 'AGENT'], body)).status, m + ' ' + path).toBe(403);
    }
  });
  it('what a normal admin keeps still works', async () => {
    expect((await call('GET', '/users', ADMIN)).status).toBe(200);
    expect((await call('GET', '/dashboard/kpi', ADMIN)).status).toBe(200);
    expect((await call('GET', '/settings', ADMIN)).status).toBe(200);
  });
});

describe('dashboard figures', () => {
  it('a normal admin only gets profit, loss, net and the ticket counts', async () => {
    const k = await (await call('GET', '/dashboard/kpi', ADMIN)).json();
    expect(k).toEqual({ profit: 100, loss: 30, net: 70, profitEur: 20, lossEur: 5, netEur: 15, ticketsOpen: 2, ticketsWon: 3, ticketsLost: 4 });
  });
  it('the super admin gets those plus the full picture', async () => {
    const k = await (await call('GET', '/dashboard/kpi', SUPER)).json();
    expect(k).toMatchObject({ profit: 100, loss: 30, net: 70, ticketsOpen: 2, ticketsWon: 3, ticketsLost: 4, turnover: 550, turnoverEur: 110, openLiability: 200, openLiabilityEur: 40, openBets: 3, ggr: 150, ggrEur: 40 });
    expect(k.totalUsers).toBeGreaterThan(0);
  });
});

describe('restoring a cancelled ticket (super admin only)', () => {
  it('cancel keeps a snapshot; restore puts the ticket back and takes the refund again', async () => {
    mocks.legs.set('bet-pending', ['PENDING']);
    expect((await call('POST', '/bets/bet-pending/cancel', ADMIN, { reason: 'gabim i lojtarit' })).status).toBe(200);
    expect(mocks.bets.has('bet-pending')).toBe(false);
    expect(mocks.users.get('user-1').balance).toBe(20);
    expect(JSON.parse(mocks.calls.cancellations[0].snapshot).bet.id).toBe('bet-pending');
    const list = await (await call('GET', '/cancellations', SUPER)).json();
    expect(list.items[0]).toMatchObject({ canRestore: true });
    const res = await call('POST', '/cancellations/1/restore', SUPER);
    expect(res.status).toBe(200);
    expect(mocks.bets.get('bet-pending')).toMatchObject({ id: 'bet-pending', status: 'PENDING' });
    expect(mocks.users.get('user-1').balance).toBe(10);        // the refunded stake is taken again
    expect(mocks.calls.audit.some((a) => a.action === 'BET_RESTORE' && a.actor_id === 'super-1')).toBe(true);
    const again = await call('POST', '/cancellations/1/restore', SUPER);
    expect(again.status).toBe(400); expect((await again.json()).code).toBe('ALREADY_RESTORED');
    expect(mocks.users.get('user-1').balance).toBe(10);        // never twice
  });
  it('an admin cannot restore (403)', async () => {
    mocks.legs.set('bet-pending', ['PENDING']);
    await call('POST', '/bets/bet-pending/cancel', ADMIN, { reason: 'gabim i lojtarit' });
    expect((await call('POST', '/cancellations/1/restore', ADMIN)).status).toBe(403);
    expect(mocks.bets.has('bet-pending')).toBe(false);
  });
  it('refused (nothing changes) when the player already spent the refund', async () => {
    mocks.legs.set('bet-pending', ['PENDING']);
    await call('POST', '/bets/bet-pending/cancel', ADMIN, { reason: 'gabim i lojtarit' });
    mocks.users.get('user-1').balance = 5;
    const res = await call('POST', '/cancellations/1/restore', SUPER);
    expect(res.status).toBe(400); expect((await res.json()).code).toBe('INSUFFICIENT_BALANCE');
    expect(mocks.bets.has('bet-pending')).toBe(false); expect(mocks.users.get('user-1').balance).toBe(5);
  });
  it('a cancelled WON ticket and an old cancellation without snapshot are not restorable', async () => {
    mocks.legs.set('bet-won', ['WON']);
    await call('POST', '/bets/bet-won/cancel', SUPER, { reason: 'gabim i rezultatit' });
    const w = await call('POST', '/cancellations/1/restore', SUPER);
    expect(w.status).toBe(400); expect((await w.json()).code).toBe('WON_NOT_SUPPORTED');
    mocks.calls.cancellations.push({ id: 2, bet_id: 'old', user_id: 'user-1', currency: 'ALL', status_before: 'PENDING', balance_change: 10, snapshot: null, restored_at: null });
    const o = await call('POST', '/cancellations/2/restore', SUPER);
    expect(o.status).toBe(400); expect((await o.json()).code).toBe('NO_SNAPSHOT');
  });
});

describe('ticket deletion switch', () => {
  it('on by default: an admin deletes a ticket (stake back), everybody reads the switch', async () => {
    expect((await (await call('GET', '/settings', ADMIN)).json()).ticketDeletionAllowed).toBe(true);
    const res = await call('POST', '/bets/bet-pending/cancel', ADMIN, { reason: 'gabim i lojtarit' });
    expect(res.status).toBe(200);
    expect(mocks.bets.has('bet-pending')).toBe(false);          // cancelled = refunded and removed from the list
    expect(mocks.users.get('user-1').balance).toBe(20);        // stake of 10 back
    expect((await call('POST', '/bets/bet-pending/cancel', ADMIN, { reason: 'gabim i lojtarit' })).status).toBe(404); // gone: cannot be refunded twice
    expect(mocks.users.get('user-1').balance).toBe(20);
  });
  it('only the super admin flips it, and then admins can no longer delete', async () => {
    expect((await call('PUT', '/settings/ticket-deletion', ADMIN, { allowed: false })).status).toBe(403);
    expect((await call('PUT', '/settings/ticket-deletion', SUPER, { allowed: 'no' })).status).toBe(400);
    const off = await call('PUT', '/settings/ticket-deletion', SUPER, { allowed: false });
    expect(off.status).toBe(200);
    expect((await off.json()).ticketDeletionAllowed).toBe(false);
    expect((await (await call('GET', '/settings', ADMIN)).json()).ticketDeletionAllowed).toBe(false);
    const blocked = await call('POST', '/bets/bet-pending/cancel', ADMIN, { reason: 'gabim i lojtarit' });
    expect(blocked.status).toBe(403);
    expect((await blocked.json()).code).toBe('TICKET_DELETE_DISABLED');
    expect(mocks.bets.has('bet-pending')).toBe(true);
    expect(mocks.users.get('user-1').balance).toBe(10);        // nothing moved
    // the super admin always can (his own delete route, and the admin route too)
    expect((await call('DELETE', '/bets/bet-void', SUPER)).status).toBe(200);
    // and turning it back on gives the admins their button again
    await call('PUT', '/settings/ticket-deletion', SUPER, { allowed: true });
    expect((await call('POST', '/bets/bet-pending/cancel', ADMIN, { reason: 'gabim i lojtarit' })).status).toBe(200);
  });
  it('the switch is logged; the log itself is the super admin\'s alone (an admin gets 403)', async () => {
    await call('PUT', '/settings/ticket-deletion', SUPER, { allowed: false });
    expect(mocks.calls.audit.some((a) => a.action === 'SETTING_TICKET_DELETION' && a.actor_id === 'super-1')).toBe(true);
    expect((await call('GET', '/audit-log', ADMIN)).status).toBe(403);
    const forSuper = (await (await call('GET', '/audit-log', SUPER)).json()).entries;
    expect(forSuper.some((e) => e.action === 'SETTING_TICKET_DELETION')).toBe(true);
  });
  it('an admin cannot cancel a ticket that has a result: won, lost, void or with a decided leg is the super admin\'s alone', async () => {
    mocks.bets.set('bet-lost', { id: 'bet-lost', user_id: 'user-1', stake: 10, potential_return: 30, status: 'LOST' });
    for (const id of ['bet-won', 'bet-lost', 'bet-void']) {
      const res = await call('POST', `/bets/${id}/cancel`, ADMIN, { reason: 'duhet anuluar' });
      expect(res.status).toBe(403);
      expect((await res.json()).code).toBe('ONLY_SUPER_ADMIN');
      expect(mocks.bets.has(id)).toBe(true);
    }
    // an open accumulator where one match already finished (leg won) is locked too
    mocks.legs.set('bet-pending', ['WON', 'PENDING']);
    const res = await call('POST', '/bets/bet-pending/cancel', ADMIN, { reason: 'duhet anuluar' });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('ONLY_SUPER_ADMIN');
    expect(mocks.bets.has('bet-pending')).toBe(true);
    expect(mocks.users.get('user-1').balance).toBe(10);        // nothing moved
    expect(mocks.calls.cancellations).toHaveLength(0);
    expect((await call('POST', '/bets/nope/cancel', ADMIN, { reason: 'x y z' })).status).toBe(404);
  });
  it('the super admin can cancel a ticket that already has a result', async () => {
    mocks.legs.set('bet-won', ['WON']);
    const res = await call('POST', '/bets/bet-won/cancel', SUPER, { reason: 'gabim i rezultatit' });
    expect(res.status).toBe(200);
    expect(mocks.bets.has('bet-won')).toBe(false);
    expect(mocks.calls.cancellations[0]).toMatchObject({ bet_id: 'bet-won', actor_role: 'SUPER_ADMIN', status_before: 'WON', decided_legs: 1 });
    expect(mocks.calls.cancellations[0].seen_at).not.toBeNull(); // his own cancellation is not a notification for himself
  });
  it('an admin must write a reason; the cancellation is recorded unread for the super admin', async () => {
    for (const body of [undefined, { reason: '' }, { reason: '  ab ' }]) {
      const res = await call('POST', '/bets/bet-pending/cancel', ADMIN, body);
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe('REASON_REQUIRED');
    }
    expect(mocks.bets.has('bet-pending')).toBe(true);
    expect((await call('POST', '/bets/bet-pending/cancel', ADMIN, { reason: 'Lojtari e vendosi gabim' })).status).toBe(200);
    expect(mocks.calls.cancellations).toHaveLength(1);
    expect(mocks.calls.cancellations[0]).toMatchObject({ bet_id: 'bet-pending', actor_id: 'admin-1', reason: 'Lojtari e vendosi gabim', seen_at: null });
    expect(mocks.calls.audit.some((a) => a.action === 'BET_CANCEL')).toBe(true);
  });
  it('the notification: only the super admin reads the unread count and marks them read', async () => {
    await call('POST', '/bets/bet-pending/cancel', ADMIN, { reason: 'arsye e vlefshme' });
    expect((await call('GET', '/cancellations/unread', ADMIN)).status).toBe(403);
    expect((await call('POST', '/cancellations/seen', ADMIN)).status).toBe(403);
    expect((await (await call('GET', '/cancellations/unread', SUPER)).json()).unread).toBe(1);
    expect((await call('POST', '/cancellations/seen', SUPER)).status).toBe(200);
    expect((await (await call('GET', '/cancellations/unread', SUPER)).json()).unread).toBe(0);
  });
});


describe('moving accounts between admins (super admin)', () => {
  it('hierarchy lists every admin with his agents and users', async () => {
    const res = await call('GET', '/hierarchy', SUPER);
    expect(res.status).toBe(200);
    const h = await res.json();
    const a1 = h.admins.find((a) => a.id === 'admin-1');
    expect(a1.agents.map((a) => a.id)).toEqual(['agent-1']);
    expect(a1.agents[0].users.map((u) => u.id)).toEqual(['user-1']);
  });
  it('a normal admin cannot read the hierarchy or move anybody', async () => {
    expect((await call('GET', '/hierarchy', ADMIN)).status).toBe(403);
    expect((await call('PATCH', '/accounts/user-2/admin', ADMIN, { adminId: 'admin-1' })).status).toBe(403);
  });
  it('moves one user to another admin as a direct user', async () => {
    const res = await call('PATCH', '/accounts/user-1/admin', SUPER, { adminId: 'admin-2' });
    expect(res.status).toBe(200);
    expect(mocks.users.get('user-1')).toMatchObject({ admin_id: 'admin-2', agent_id: null });
  });
  it('moves one user under an agent of the target admin, but not under a foreign agent', async () => {
    expect((await call('PATCH', '/accounts/user-1/admin', SUPER, { adminId: 'admin-2', agentId: 'agent-2' })).status).toBe(200);
    expect(mocks.users.get('user-1')).toMatchObject({ admin_id: 'admin-2', agent_id: 'agent-2' });
    expect((await call('PATCH', '/accounts/user-2/admin', SUPER, { adminId: 'admin-1', agentId: 'agent-2' })).status).toBe(400);
  });
  it('moves an agent together with his users', async () => {
    expect((await call('PATCH', '/accounts/agent-1/admin', SUPER, { adminId: 'admin-2' })).status).toBe(200);
    expect(mocks.users.get('agent-1').admin_id).toBe('admin-2');
    expect(mocks.users.get('user-1').admin_id).toBe('admin-2');
  });
  it('refuses a target that is not an admin', async () => {
    expect((await call('PATCH', '/accounts/user-1/admin', SUPER, { adminId: 'agent-2' })).status).toBe(400);
  });
});

describe('admin sets the currency of his agents / players', () => {
  it('an admin switches his own agent to euro-only once the lek wallet is empty, never a stranger\'s account', async () => {
    expect((await call('PATCH', '/users/agent-1/currency', ADMIN, { currency: 'EUR' })).status).toBe(400); // still holds lek
    mocks.users.get('agent-1').balance = 0;
    expect((await call('PATCH', '/users/agent-1/currency', ADMIN, { currency: 'EUR' })).status).toBe(200);
    expect(mocks.users.get('agent-1').account_currency).toBe('EUR');
    expect((await call('PATCH', '/users/agent-2/currency', ADMIN, { currency: 'ALL' })).status).toBe(404); // belongs to admin-2
    expect((await call('PATCH', '/users/user-1/currency', ADMIN, { currency: 'ALL' })).status).toBe(200);
    expect((await call('PATCH', '/users/user-1/currency', ADMIN, { currency: 'nope' })).status).toBe(400);
  });
  it('the super admin may change any agent', async () => {
    expect((await call('PATCH', '/users/agent-2/currency', SUPER, { currency: 'BOTH' })).status).toBe(200);
  });
});
