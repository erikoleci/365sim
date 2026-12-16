import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

// Shapes as returned by 1-3plus.org on 16.12.2026 (UE Sant Andreu - Valencia, Copa del Rey, fixture 517926846).
const bets = [
  { id: 21001, name: '1x2', code: '1x2', values: [{ value: '1', odd: '4.36' }, { value: 'x', odd: '3.83' }, { value: '2', odd: '1.76' }], _v7: true, _b365: true, _pre: true },
  { id: 21128, name: 'TGK_L/P', code: 'TGK_L/P', displayName: 'Totali Goditjeve Këndore - Lart / Poshtë', _v7: true, _b365: true, _pre: true, values: [
    { value: 'over|s3.5', odd: null, missing: true }, { value: 'under|s3.5', odd: '21.81' },
    { value: 'over|s8.5', odd: '1.80' }, { value: 'under|s8.5', odd: '1.93' },
    { value: 'over|s9', odd: '2.02', _wl2: 1 }, { value: 'under|s9', odd: '1.68', _wl2: 1 }, // whole line: skipped
    { value: 'over|s9.5', odd: '2.27' }, { value: 'under|s9.5', odd: '1.52' },
  ] },
  { id: 22375, name: 'E1_TGK_L/P', code: 'E1_TGK_L/P', displayName: 'Ekipi 1 - Totali Goditjeve Këndore - Lart / Poshtë, Koha E Rregullt', _v7: true, _b365: true, _pre: true,
    values: [{ value: 'over|s3.5', odd: '1.61' }, { value: 'under|s3.5', odd: '2.14' }] },
  { id: 22376, name: 'E2_TGK_L/P', code: 'E2_TGK_L/P', displayName: 'Ekipi 2 - Totali Goditjeve Këndore - Lart / Poshtë', _v7: true, _b365: true, _pre: true,
    values: [{ value: 'over|s4.5', odd: '1.78' }, { value: 'under|s4.5', odd: '1.87' }] },
  { id: 21617, name: 'P1_TGK_HA_L/P', code: 'P1_TGK_HA_L/P', _v7: true, _pre: true, _model: true, _lf: true, values: [{ value: 'over|s3.5', odd: '1.27' }, { value: 'under|s3.5', odd: '1.95' }] },
  // a corner total their MODEL made up: never used even though the code matches
  { id: 99, name: 'TGK_L/P', code: 'TGK_L/P', _v7: true, _engine: true, _model: true, values: [{ value: 'over|s10.5', odd: '3.00' }, { value: 'under|s10.5', odd: '1.30' }] },
  { id: 98, name: 'Kartona', code: 'KRT_L/P', displayName: 'Totali i Kartonave - Lart / Poshtë', _v7: true, _b365: true, _pre: true, values: [{ value: 'over|s4.5', odd: '2.10' }, { value: 'under|s4.5', odd: '1.66' }] },
  { id: 97, name: 'P1 Kartona', code: 'P1_KRT', displayName: 'Pjesa 1rë - Totali i Kartonave - Lart / Poshtë', _v7: true, _b365: true, values: [{ value: 'over|s1.5', odd: '2' }, { value: 'under|s1.5', odd: '1.7' }] },
];

describe('1-3plus: Bet365 prices only, nothing from their model', async () => {
  vi.resetModules();
  vi.doMock('../server/db.js', () => ({ pool: { query: async () => ({ rows: [] }) }, default: { query: async () => ({ rows: [] }) } }));
  const { convertBets, injectTp, londonHas, parseFixtureIndex, findTpMatch, isRealBet365 } = await import('../server/providers/threeplus/markets.js');
  const { convertOdds, injectMarkets } = await import('../server/providers/1xbet/markets.js');
  const { mapEventToMatch } = await import('../server/oddsUtils.js');
  const { determineLegOutcome } = await import('../server/matchSettlement.js');
  const { describeMarket } = await import('../server/marketRules.js');

  it('keeps only real Bet365 markets', () => {
    expect(isRealBet365(bets[1])).toBe(true);
    expect(isRealBet365(bets[4])).toBe(false);
    expect(isRealBet365(bets[5])).toBe(false);
    const c = convertBets(bets);
    expect(c.corners.map((m) => m.label)).toEqual(['Kornera Lart/Poshtë', 'Pritesi Total Korneve', 'Udhetuesi Total Korneve']);
    expect(c.corners[0].outcomes).toEqual([
      { name: 'Lart', price: 1.8, point: 8.5 }, { name: 'Poshtë', price: 1.93, point: 8.5 },
      { name: 'Lart', price: 2.27, point: 9.5 }, { name: 'Poshtë', price: 1.52, point: 9.5 },
    ]); // 3.5 one-sided and the whole line 9 are out; the model's 10.5 never appears
    expect(c.cards.map((m) => m.label)).toEqual(['Lart/Poshtë Kartona']); // the 1st-half card market is out
  });
  it('fixtures and safe matching', () => {
    const list = parseFixtureIndex({ fixtureIndex: {
      517926846: { h: 'Sant Andreu', a: 'Valencia', k: '2026-12-16T20:00:00.000Z', il: false, l: { i: 291363723, n: 'Copa Del Rey', c: 'Spain' } },
      501149227: { h: 'Arosa SC', a: 'Atl. Madrid', k: '2026-12-16T20:00:00.000Z', l: { i: 291363723 } },
    } });
    expect(findTpMatch({ home_team: 'UE Sant Andreu', away_team: 'Valencia CF', start_time: '2026-12-16T20:00:00Z' }, list)).toMatchObject({ id: '517926846' });
    expect(findTpMatch({ home_team: 'Valencia CF', away_team: 'UE Sant Andreu', start_time: '2026-12-16T20:00:00Z' }, list)).toBeNull();
    expect(findTpMatch({ home_team: 'UE Sant Andreu', away_team: 'Valencia CF', start_time: '2026-12-16T22:00:00Z' }, list)).toBeNull();
  });
  it('second provider over the 1xBet backup, never over LondonPro365', () => {
    const base = { bookmakers: [{ title: 'L', markets: [{ key: 'h2h', outcomes: [] }] }] };
    const xb = injectMarkets(base, convertOdds([{ name: 'Corners', odds: [{ groupId: 4, name: 'Total', outcomes: [{ name: 'Over (9.5)', parameter: 9.5, odd: 2.24 }, { name: 'Under (9.5)', parameter: 9.5, odd: 1.6 }] }] }])).ev;
    const { ev, summary } = injectTp(xb, convertBets(bets));
    expect(summary).toMatchObject({ added: 4, replacedXbet: 1 });
    expect(ev.bookmakers[0].markets.filter((m) => m.label === 'Kornera Lart/Poshtë').map((m) => m.key)).toEqual(['x3p_corners_total']);
    // the 1xBet fill then sees corners as covered and adds none back
    expect(injectMarkets(ev, convertOdds([{ name: 'Corners', odds: [{ groupId: 4, name: 'Total', outcomes: [{ name: 'Over (9.5)', parameter: 9.5, odd: 2.24 }, { name: 'Under (9.5)', parameter: 9.5, odd: 1.6 }] }] }]), ['corners']).summary.skippedProviderHas).toEqual(['corners']);
    const withLondon = { bookmakers: [{ title: 'L', markets: [{ key: 'k', label: 'Lart/Poshtë Korne Totali', outcomes: [{ name: 'Lart', price: 2, point: 9.5 }] }] }] };
    expect(londonHas(withLondon, 'corners')).toBe(true);
    expect(injectTp(withLondon, convertBets(bets)).summary.skippedLondonHas).toEqual(['corners']);
  });
  it('shows on the board, auto-settles, closed in play', () => {
    const { ev } = injectTp({ home_team: 'UE Sant Andreu', away_team: 'Valencia CF', bookmakers: [{ title: 'L', markets: [] }] }, convertBets(bets));
    const match = mapEventToMatch({ id: 'l365-sa', raw_json: JSON.stringify(ev), home_team: 'UE Sant Andreu', away_team: 'Valencia CF', start_time: '2026-12-16T20:00:00Z', status: 'UPCOMING' });
    const mk = match.markets.find((m) => m.name === 'Kornera Lart/Poshtë');
    expect(mk.options.map((o) => o.id)).toEqual(['Lart-8.5', 'Poshtë-8.5', 'Lart-9.5', 'Poshtë-9.5']);
    for (const label of ['Kornera Lart/Poshtë', 'Pritesi Total Korneve', 'Udhetuesi Total Korneve', 'Lart/Poshtë Kartona']) {
      expect(describeMarket('x', label).autoSettles, label).toBe(true);
      expect(describeMarket('x', label).inPlay, label).toBe('blocked');
    }
    const leg = { market_id: 'l365-sa-x', market_name: 'Kornera Lart/Poshtë', selection_id: 'Lart-9.5', selection_name: 'Lart 9.5', match_home: 'UE Sant Andreu', match_away: 'Valencia CF' };
    expect(determineLegOutcome(leg, { winner: 'AWAY', totalGoals: 2, homeScore: 0, awayScore: 2, stats: { cornersHome: 4, cornersAway: 6 } })).toBe('WON');
    expect(determineLegOutcome(leg, { winner: 'AWAY', totalGoals: 2, homeScore: 0, awayScore: 2, stats: { cornersHome: 4, cornersAway: 5 } })).toBe('LOST');
  });
});

// ---------- against a real PostgreSQL (SCORES365_TEST_DATABASE_URL) ----------
const URL = process.env.SCORES365_TEST_DATABASE_URL;
(URL ? describe : describe.skip)('1-3plus fill: real database', () => {
  let pool, fillMod, demand;
  const kick = new Date(Date.now() + 5 * 3600000);
  const calls = [];
  beforeAll(async () => {
    vi.resetModules();
    vi.doUnmock('../server/db.js');
    process.env.DATABASE_URL = URL;
    process.env.THREEPLUS_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjE3OTc1MDAwMDB9.signature-for-tests';
    const db = await import('../server/db.js');
    pool = db.pool;
    await db.initDb().catch(() => {});
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_id TEXT');
    await db.initDb();
    await (await import('../server/migrate.js')).runMigrations(pool);
    fillMod = await import('../server/providers/threeplus/fill.js');
    demand = await import('../server/providers/demand.js');
    await pool.query("DELETE FROM matches_cache WHERE id = 'l365-tp'; DELETE FROM kv_store WHERE key LIKE 'threeplus%'");
    await pool.query(`INSERT INTO matches_cache (id, league, home_team, away_team, start_time, status, raw_json, fetched_at) VALUES ('l365-tp','l365_spain__copa_del_rey','UE Sant Andreu','Valencia CF',$1,'UPCOMING',$2,$3)`,
      [kick.toISOString(), JSON.stringify({ bookmakers: [{ title: 'LondonPro365', markets: [{ key: 'h2h', outcomes: [] }] }] }), Date.now()]);
  }, 60000);
  afterAll(async () => { if (pool) { await pool.query("DELETE FROM matches_cache WHERE id = 'l365-tp'"); await pool.end(); } });

  const resp = (status, body) => ({ status, ok: status < 300, text: async () => JSON.stringify(body) });
  const fetchImpl = async (url, init) => {
    calls.push({ url, cookie: init.headers.Cookie });
    if (url.includes('/page-content')) return resp(200, { hasMore: false, fixtureIndex: { 517926846: { h: 'Sant Andreu', a: 'Valencia', k: kick.toISOString(), l: { i: 291363723 } } } });
    if (url.includes('/odds-batch')) return resp(200, { oddsIndex: { 517926846: { bets } } });
    return resp(404, {});
  };

  it('with THREEPLUS_ALL_UPCOMING=0, nothing is requested for a match nobody opened', async () => {
    process.env.THREEPLUS_ALL_UPCOMING = '0';
    try {
      const svc = fillMod.__newTpFillForTests({ fetchImpl });
      expect((await svc.run({ force: true })).needed).toBe(0);
      expect(calls).toHaveLength(0);
    } finally { delete process.env.THREEPLUS_ALL_UPCOMING; }
  });
  it('an opened match gets the Bet365 corner / card markets, with the session cookie, in 2 requests', async () => {
    const svc = fillMod.__newTpFillForTests({ fetchImpl });
    demand.noteDemand('l365-tp');
    const r = await svc.run({ force: true });
    expect(r).toMatchObject({ needed: 1, linked: 1, oddsRequests: 1, filled: 1, marketsAdded: 4 });
    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.cookie.startsWith('token=eyJ'))).toBe(true);
    const ev = JSON.parse((await pool.query("SELECT raw_json FROM matches_cache WHERE id = 'l365-tp'")).rows[0].raw_json);
    expect(ev.bookmakers[0].markets.map((m) => m.key)).toEqual(['h2h', 'x3p_corners_total', 'x3p_corners_home', 'x3p_corners_away', 'x3p_cards_total']);
    expect((await svc.run({ force: true })).needed).toBe(0); // refreshed recently: no new request
    expect(calls).toHaveLength(2);
    const st = await svc.status();
    expect(JSON.stringify(st)).not.toContain('signature-for-tests');
    expect(st.tokenExpiresAt).toBe('2026-12-17T09:33:20.000Z');
  });
  it('an expired session stops it and says so, without breaking anything', async () => {
    const svc = fillMod.__newTpFillForTests({ fetchImpl: async () => resp(401, { error: 'Session expired', code: 'SESSION_EXPIRED' }) });
    demand.noteDemand('l365-tp');
    await pool.query("UPDATE matches_cache SET raw_json = $1 WHERE id = 'l365-tp'", [JSON.stringify({ bookmakers: [{ title: 'L', markets: [] }] })]);
    const r = await svc.run({ force: true });
    expect(r.error).toMatchObject({ code: 'TOKEN_EXPIRED' });
    expect((await svc.status()).tokenExpired).toBe(true);
  });
});
