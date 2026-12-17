// Casino result per player, kept apart from the bets (the wallet is the same one). Report only: it does not touch the
// commission or the "Diferenca" of the bets report. Amounts are per currency (ALL / EUR), from the player's side:
//   stake = what he played, payout = what he got back, net = payout - stake (positive = the player won, the house lost).
import { userMetrics } from './commission.js';

export async function casinoMetrics(pool, { rangeStart, rangeEnd, adminId = null, agentId = null }) {
  const { rows } = await pool.query(
    `SELECT r.user_id, r.currency, COUNT(*)::int AS rounds,
            COALESCE(SUM(r.stake), 0) AS stake, COALESCE(SUM(r.payout), 0) AS payout
     FROM casino_rounds r JOIN users u ON u.id = r.user_id
     WHERE r.created_at >= $1 AND r.created_at < $2 AND r.status = 'FINISHED'
       AND ($3::text IS NULL OR COALESCE(u.admin_id, (SELECT x.admin_id FROM users x WHERE x.id = u.agent_id)) = $3)
       AND ($4::text IS NULL OR u.agent_id = $4 OR u.id = $4)
     GROUP BY r.user_id, r.currency`,
    [rangeStart, rangeEnd, adminId, agentId]
  );
  return rows.map((r) => ({ userId: r.user_id, currency: r.currency === 'EUR' ? 'EUR' : 'ALL', rounds: r.rounds, stake: Number(r.stake), payout: Number(r.payout) }));
}

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const emptyPart = () => ({ bets: { tickets: 0, stake: 0, won: 0, net: 0 }, casino: { rounds: 0, stake: 0, payout: 0, net: 0 } });

// One row per player: the bets (tickets, stake, what the winning tickets paid, net for the player) next to the casino.
export function buildResultRows(people, betRows, casinoRows) {
  const byUser = new Map(people.map((p) => [p.id, { id: p.id, name: p.name, username: p.username, self: p.role === 'AGENT', agentId: p.agent_id ?? null, isActive: p.is_active !== false, ALL: emptyPart(), EUR: emptyPart() }]));
  for (const m of betRows) {
    const row = byUser.get(m.userId); if (!row) continue;
    const b = row[m.currency].bets; b.tickets += m.tickets; b.stake += m.xhiro; b.won += m.fitim;
  }
  for (const m of casinoRows) {
    const row = byUser.get(m.userId); if (!row) continue;
    const c = row[m.currency].casino; c.rounds += m.rounds; c.stake += m.stake; c.payout += m.payout;
  }
  const rows = [...byUser.values()];
  for (const row of rows) for (const cur of ['ALL', 'EUR']) {
    const p = row[cur];
    p.bets.stake = r2(p.bets.stake); p.bets.won = r2(p.bets.won); p.bets.net = r2(p.bets.won - p.bets.stake);
    p.casino.stake = r2(p.casino.stake); p.casino.payout = r2(p.casino.payout); p.casino.net = r2(p.casino.payout - p.casino.stake);
  }
  return rows;
}

export function sumResultRows(rows) {
  const t = { ALL: emptyPart(), EUR: emptyPart() };
  for (const row of rows) for (const cur of ['ALL', 'EUR']) {
    for (const k of ['tickets', 'stake', 'won', 'net']) t[cur].bets[k] = r2(t[cur].bets[k] + row[cur].bets[k]);
    for (const k of ['rounds', 'stake', 'payout', 'net']) t[cur].casino[k] = r2(t[cur].casino[k] + row[cur].casino[k]);
  }
  return t;
}

// Everything for one scope in one call. `people` = the players (role USER) in scope.
// `showCasino` false (the super admin has not opened the casino for everyone): the casino figures are not even read, the
// response says casinoVisible:false and nobody sees a casino column, block or tab.
export async function resultsReport(pool, { rangeStart, rangeEnd, adminId = null, agentId = null, people, showCasino = true }) {
  const [betRows, casinoRows] = await Promise.all([
    userMetrics(pool, { rangeStart, rangeEnd, adminId, agentId }),
    showCasino ? casinoMetrics(pool, { rangeStart, rangeEnd, adminId, agentId }) : Promise.resolve([]),
  ]);
  const rows = buildResultRows(people, betRows, casinoRows);
  return { rows, totals: sumResultRows(rows), casinoVisible: Boolean(showCasino) };
}
