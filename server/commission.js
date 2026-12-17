// Agent commission.
//   - tickets with a single result (live or not; a 45/90 pick counts as two results) ............ COMMISSION_SINGLE_PCT  (default 4%)
//   - tickets with two or more results (a live leg included) . COMMISSION_MULTI_PCT   (default 8%)
// It is counted on the stake the moment the ticket is placed (open, won or lost), so the agent sees what he earns from
// every bet straight away. Cancelled and refunded (void) tickets earn nothing. Lek and euro are kept apart
// (currency 'ALL' = lek, 'EUR' = euro).
const pct = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : fallback;
};
export const COMMISSION_SINGLE_PCT = pct(process.env.COMMISSION_SINGLE_PCT, 4);
export const COMMISSION_MULTI_PCT = pct(process.env.COMMISSION_MULTI_PCT, 8);

// "Results" of a selection: a half-time/full-time pick ("45/90", "1/2") is TWO results (the half-time and the full-time
// one), and so is a combined market ("Rezultat Final & Numri i Golave", "Rezultat Final/Gol-Gol", "Rezultat Final me Kartona",
// "Rezultati Final Gola 3+": a 1/X/2 together with a goals or cards condition). Everything else is one result: 1, X, 2,
// 2+ / 3+ / 4+, GG, JG, over/under, double chance. A ticket with
// two or more results in total earns the higher rate -- also a single "Bast i Thjeshte" on 45/90.
export const MULTI_RESULT_MARKET_RE = '(&|^\\s*(45\\s*/\\s*90|ht\\s*/?\\s*ft|pushimi?\\s*/?\\s*fund|pjesa e par[eë]\\s*/\\s*(finale|fund)|rezultati (i )?(pjesa|pjeses|ne)\\s.*pushim?.*/|rezultati pjesa e par[eë]\\s*/|rezultat final\\s*/\\s*gol|rezultat (final|i p[12]) me kartona|rezultati final gola))';
export const resultsInSelection = (marketName) => (new RegExp(MULTI_RESULT_MARKET_RE, 'i').test(String(marketName || '')) ? 2 : 1);

// Ticket statuses that earn commission.
export const COMMISSION_STATUSES = ['PENDING', 'WON', 'LOST'];

export const emptyMetrics = () => ({ xhiro: 0, fitim: 0, pending: 0, activeTickets: 0, tickets: 0, commission: 0 });

// One row per (user, currency) with everything the report needs, for tickets created in [rangeStart, rangeEnd).
export async function userMetrics(pool, { rangeStart, rangeEnd, adminId = null, agentId = null }) {
  const { rows } = await pool.query(
    `WITH t AS (
       SELECT b.user_id, b.currency, b.stake, b.potential_return, b.status,
              CASE WHEN (SELECT COALESCE(SUM(CASE WHEN s.market_name ~* $8 THEN 2 ELSE 1 END), 0) FROM bet_selections s WHERE s.bet_id = b.id) >= 2
                   THEN $4::numeric ELSE $3::numeric END AS rate
       FROM bets b
       JOIN users u ON u.id = b.user_id
       WHERE b.created_at >= $1 AND b.created_at < $2 AND b.status NOT IN ('CANCELLED', 'VOID')
         AND ($5::text IS NULL OR COALESCE(u.admin_id, (SELECT x.admin_id FROM users x WHERE x.id = u.agent_id)) = $5)
         AND ($6::text IS NULL OR u.agent_id = $6 OR u.id = $6)
     )
     SELECT user_id, currency,
            COUNT(*)::int AS tickets,
            COALESCE(SUM(stake), 0) AS xhiro,
            COALESCE(SUM(potential_return) FILTER (WHERE status = 'WON'), 0) AS fitim,
            COALESCE(SUM(stake) FILTER (WHERE status = 'PENDING'), 0) AS pending,
            COUNT(*) FILTER (WHERE status = 'PENDING')::int AS active_tickets,
            COALESCE(SUM(stake * rate / 100) FILTER (WHERE status = ANY($7::text[])), 0) AS commission
     FROM t GROUP BY user_id, currency`,
    [rangeStart, rangeEnd, COMMISSION_SINGLE_PCT, COMMISSION_MULTI_PCT, adminId, agentId, COMMISSION_STATUSES, MULTI_RESULT_MARKET_RE]
  );
  return rows.map((r) => ({
    userId: r.user_id, currency: r.currency === 'EUR' ? 'EUR' : 'ALL',
    xhiro: Number(r.xhiro), fitim: Number(r.fitim), pending: Number(r.pending),
    activeTickets: r.active_tickets, tickets: r.tickets, commission: Number(r.commission),
  }));
}

export const addMetrics = (a, b) => ({
  xhiro: a.xhiro + b.xhiro, fitim: a.fitim + b.fitim, pending: a.pending + b.pending,
  activeTickets: a.activeTickets + b.activeTickets, tickets: a.tickets + b.tickets, commission: a.commission + b.commission,
});

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// The columns of the report (every figure from the company's side, open tickets included):
//   xhiro      = every stake placed (not cancelled / refunded)
//   fitim      = what the winning tickets pay out
//   diferenca  = xhiro - fitim                  (owner's rule 17.12: the commission is NOT taken out here)
//   percAgjentit = commission                   (what the agent keeps: 4% / 8% of every stake)
//   kompania   = diferenca - commission         (= xhiro - fitim - commission: the company's own share, commission taken once)
// e.g. 2 open tickets of 20 and 10 at 8%: diferenca 30, % agjentit 1.60 + 0.80 = 2.40, kompania 27.60.
export function finishMetrics(m) {
  const diferenca = m.xhiro - m.fitim;
  return {
    xhiro: round2(m.xhiro), fitim: round2(m.fitim), pending: round2(m.pending),
    activeTickets: m.activeTickets, tickets: m.tickets,
    diferenca: round2(diferenca),
    percAgjentit: round2(m.commission),
    kompania: round2(diferenca - m.commission),
  };
}

// Builds the report tree: admin group -> agent rows (each with its players) + a "direct" row for users that
// have no agent. Every figure exists once for lek (ALL) and once for euro (EUR), never added together.
// admins/agents/users are plain users rows (id, name, username, is_active, admin_id, agent_id).
export function buildCommissionReport({ admins, agents, users, metrics }) {
  const byUser = new Map();
  for (const m of metrics) {
    const e = byUser.get(m.userId) || { ALL: emptyMetrics(), EUR: emptyMetrics() };
    e[m.currency] = addMetrics(e[m.currency], m);
    byUser.set(m.userId, e);
  }
  const sumOf = (list) => {
    const t = { ALL: emptyMetrics(), EUR: emptyMetrics() };
    for (const u of list) {
      const e = byUser.get(u.id);
      if (e) { t.ALL = addMetrics(t.ALL, e.ALL); t.EUR = addMetrics(t.EUR, e.EUR); }
    }
    return { ALL: finishMetrics(t.ALL), EUR: finishMetrics(t.EUR) };
  };
  const player = (u, self = false) => ({ id: u.id, name: u.name, username: u.username, isActive: u.is_active, self, currencies: sumOf([u]) });
  const owner = (x) => x.admin_id ?? null;
  // An agent (or admin) who bets himself is a player too: his own tickets are listed as the first row of his group and counted in every
  // total, so nothing a logged-in agent/admin plays is left out of the report.
  const hasTickets = (u) => byUser.has(u.id);
  const groupFor = (admin) => {
    const myAgents = agents.filter((a) => owner(a) === admin.id);
    const rows = myAgents.map((a) => {
      const own = hasTickets(a) ? [a] : [];
      const mine = users.filter((u) => u.agent_id === a.id);
      return { id: a.id, name: a.name, username: a.username, isActive: a.is_active, direct: false, currencies: sumOf([...own, ...mine]), players: [...own.map((u) => player(u, true)), ...mine.map((u) => player(u))] };
    });
    const adminSelf = admin.id != null && hasTickets(admin) ? [admin] : [];
    const direct = [...adminSelf, ...users.filter((u) => !u.agent_id && owner(u) === admin.id)];
    if (direct.length) rows.push({ id: null, name: '', username: '', isActive: true, direct: true, currencies: sumOf(direct), players: direct.map((u) => player(u, adminSelf.includes(u))) });
    const everyone = [...adminSelf, ...myAgents.filter(hasTickets), ...users.filter((u) => owner(u) === admin.id)];
    return { admin: { id: admin.id, name: admin.name, username: admin.username }, rows, totals: sumOf(everyone) };
  };
  const list = [...admins];
  const hasUnowned = [...agents, ...users].some((x) => owner(x) === null);
  if (hasUnowned && !list.some((a) => a.id === null)) list.push({ id: null, name: '', username: '' });
  const groups = list.map(groupFor).filter((g) => g.rows.length > 0 || g.admin.id !== null);
  return { rates: { single: COMMISSION_SINGLE_PCT, multi: COMMISSION_MULTI_PCT }, groups, totals: sumOf([...users, ...agents.filter(hasTickets), ...admins.filter((a) => a.id != null && hasTickets(a))]) };
}

// 'YYYY-MM' (one month) or 'all' (everything) -> the [rangeStart, rangeEnd) window and its label.
export function periodRange(param, monthRange) {
  if (param === 'all') return { rangeStart: 0, rangeEnd: Date.UTC(2100, 0, 1), label: 'all' };
  const { rangeStart, rangeEnd, label } = monthRange(param);
  return { rangeStart, rangeEnd, label };
}

// Reporting day boundaries follow the business' local time (not UTC), so a ticket placed at 00:30 local time
// lands on its own day. DST is handled by Intl.
export const REPORT_TZ = process.env.REPORT_TIMEZONE || 'Europe/Tirane';
const tzOffsetMs = (utcMs, tz) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs));
  const g = (type) => Number(parts.find((x) => x.type === type).value);
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(utcMs / 1000) * 1000;
};
// The instant (ms) at which the calendar day y-m-d starts in the time zone.
export function zonedMidnight(y, m, d, tz = REPORT_TZ) {
  const wall = Date.UTC(y, m - 1, d);
  let t = wall;
  for (let i = 0; i < 3; i++) t = wall - tzOffsetMs(t, tz);
  return t;
}
// 'YYYY-MM-DD' -> { y, m, d, key } or null when it is not a real calendar day.
export function parseDay(v) {
  const mt = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
  if (!mt) return null;
  const [y, m, d] = [Number(mt[1]), Number(mt[2]), Number(mt[3])];
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return { y, m, d, key: v };
}
// ?from=YYYY-MM-DD&to=YYYY-MM-DD (both days included, either alone = that single day), otherwise the old
// ?month=YYYY-MM / ?month=all. Returns the [rangeStart, rangeEnd) window, a label and (for a day range) from / to.
export function reportRange(query, monthRange, tz = REPORT_TZ) {
  const from = parseDay(query?.from);
  const to = parseDay(query?.to);
  if (!from && !to) return periodRange(query?.month, monthRange);
  let a = from || to;
  let b = to || from;
  if (a.key > b.key) [a, b] = [b, a];
  const next = new Date(Date.UTC(b.y, b.m - 1, b.d + 1));
  return {
    rangeStart: zonedMidnight(a.y, a.m, a.d, tz),
    rangeEnd: zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), tz),
    label: a.key === b.key ? a.key : `${a.key} – ${b.key}`,
    from: a.key, to: b.key,
  };
}
