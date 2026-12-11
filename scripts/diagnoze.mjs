// One-command health report for the live side. Reads the database only; changes nothing.
// Usage on the server:  docker exec sim365-app-1 node /app/scripts/diagnoze.mjs
// DIAG_ROOT / DIAG_ROWS_FILE exist for tests.
const ROOT = process.env.DIAG_ROOT || '/app';
const STALE_S = 150;      // a live clock older than this is frozen (same limit as the app)
const HALFTIME_S = 20 * 60; // a half-time break is shorter than this
const STUCK_H = 3;        // LIVE for longer than this = stuck record

const loadRows = async () => {
  if (process.env.DIAG_ROWS_FILE) return { rows: JSON.parse((await import('fs')).readFileSync(process.env.DIAG_ROWS_FILE, 'utf8')), bets: null, pool: null, pendingIds: new Set() };
  const { pool } = await import(ROOT + '/server/db.js');
  const { rows } = await pool.query(`SELECT id, home_team, away_team, status, start_time, live_minute, live_minute_updated_at, raw_json
    FROM matches_cache WHERE id LIKE 'l365-%' AND status IN ('LIVE','UPCOMING')
      AND start_time::timestamptz BETWEEN now() - interval '12 hours' AND now() + interval '24 hours'`);
  const bets = (await pool.query(`SELECT count(*)::int AS n FROM bets WHERE status = 'PENDING'`)).rows[0].n;
  const pendingIds = new Set((await pool.query(`SELECT DISTINCT match_id FROM bet_selections WHERE status = 'PENDING'`)).rows.map((r) => r.match_id));
  return { rows, bets, pool, pendingIds };
};

// Outcomes with a real price (> 1.00) across every bookmaker / market of the provider record.
export function openOutcomeCount(rawJson) {
  let ev; try { ev = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson; } catch { return { markets: 0, open: 0 }; }
  let markets = 0, open = 0;
  for (const b of (ev && ev.bookmakers) || []) for (const m of b.markets || []) {
    markets++;
    for (const o of m.outcomes || []) if (Number(o.price) > 1) open++;
  }
  return { markets, open };
}

export function analyse(rows, now = Date.now(), pendingIds = new Set()) {
  const live = rows.filter((r) => r.status === 'LIVE').map((r) => {
    const ageS = r.live_minute_updated_at ? Math.round((now - Number(r.live_minute_updated_at)) / 1000) : null;
    return { ...r, ageS, ...openOutcomeCount(r.raw_json) };
  });
  // Same kick-off (+-20 min) and one club name shares a word of 3+ letters ("AGF Aarhus" ~ "AGF", "Juventus Turin" ~ "Juventus").
  const words = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  const sameFixture = (a, b) => Math.abs(Date.parse(a.start_time) - Date.parse(b.start_time)) < 20 * 60000
    && [a.home_team, a.away_team].some((t) => [b.home_team, b.away_team].some((u) => words(t).some((w) => words(u).includes(w))));
  const fresh = live.filter((m) => m.ageS != null && m.ageS <= STALE_S);
  return {
    live,
    fresh,
    noOdds: fresh.filter((m) => m.open === 0),
    // frozen clock and no fresh record of the same fixture covering for it
    // The clock stands still at 45:00 during the half-time break (about 15 minutes), so that is not a frozen record.
    frozen: live.filter((m) => (m.ageS == null || m.ageS > STALE_S) && !fresh.some((f) => sameFixture(m, f))
      && !(/^45(:00)?$/.test(String(m.live_minute || '')) && m.ageS != null && m.ageS < HALFTIME_S)),
    stuck: live.filter((m) => now - Date.parse(m.start_time) > STUCK_H * 3600000),
    // Pre-match copies of games that were played on their in-play record stay UPCOMING for good (normal), so only the ones a
    // pending ticket sits on are a problem; the rest is just counted.
    notStarted: rows.filter((r) => r.status === 'UPCOMING' && Date.parse(r.start_time) < now - 10 * 60000 && pendingIds.has(r.id)),
    notStartedOther: rows.filter((r) => r.status === 'UPCOMING' && Date.parse(r.start_time) < now - 10 * 60000 && !pendingIds.has(r.id)).length,
  };
}

const line = (m) => `${m.home_team} - ${m.away_team}  [${m.id}] min ${m.live_minute || '-'}  ora e fundit ${m.ageS == null ? '?' : m.ageS + 's'}  tregje ${m.markets}, kuota te hapura ${m.open}`;

if (!process.env.DIAG_NO_RUN && !process.env.VITEST) {
  const { rows, bets, pool, pendingIds } = await loadRows();
  const a = analyse(rows, Date.now(), pendingIds);
  console.log(`== DIAGNOZE ${new Date().toISOString()} ==`);
  console.log(`LIVE me ore te fresket: ${a.fresh.length} | kopje te ngrira (te mbuluara): ${a.live.length - a.fresh.length - a.frozen.length} | kuponë të hapur: ${bets ?? '?'}`);
  console.log('\n[1] LIVE te freskuara por PA asnje kuote te hapur (klienti sheh faqe bosh):');
  a.noOdds.forEach((m) => console.log('  ' + line(m))); if (!a.noOdds.length) console.log('  (asnje)');
  console.log('\n[2] LIVE me ore te ngrire dhe PA rekord tjeter te freskët per te njejten ndeshje:');
  a.frozen.forEach((m) => console.log('  ' + line(m))); if (!a.frozen.length) console.log('  (asnje)');
  console.log(`\n[3] LIVE me shume se ${STUCK_H} ore (rekord i ngecur, duhet mbyllur):`);
  a.stuck.forEach((m) => console.log('  ' + line(m))); if (!a.stuck.length) console.log('  (asnje)');
  console.log('\n[4] UPCOMING qe ora e nisjes ka kaluar >10 min DHE kane kupon te hapur mbi to:');
  a.notStarted.forEach((m) => console.log(`  ${m.home_team} - ${m.away_team}  [${m.id}] ${m.start_time}`)); if (!a.notStarted.length) console.log('  (asnje)');
  console.log(`  (+ ${a.notStartedOther} te tjera pa kupon te hapur: kopje parandeshjeje, normale)`);
  if (pool) await pool.end();
}
