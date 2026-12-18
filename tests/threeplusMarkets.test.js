import { describe, it, expect, vi } from 'vitest';

// Every market 1-3plus shows, as it really arrives (shapes from their odds-batch answers, 16.12.2026), converted, put on the
// board (mapEventToMatch) and settled by the real settlement (determineLegOutcome) -- checked against what the market MEANS,
// for several final / half-time scores. A market whose meaning our settlement would get wrong must not be converted at all.
const b365 = { _v7: true, _b365: true };
const model = { _v7: true, _model: true, _engine: true };
const v = (value, odd) => ({ value, odd: odd == null ? null : String(odd), ...(odd == null ? { missing: true } : {}) });
const bets = [
  { id: 21001, code: '1x2', displayName: '1x2', ...b365, values: [v('1', 4.29), v('x', 3.67), v('2', 1.8)] },
  { id: 21014, code: 'P1_1x2', displayName: 'Pjesa 1rë - 1x2', ...b365, values: [v('1', 4.5), v('x', 2.2), v('2', 2.5)] },
  { id: 21064, code: 'P2_1x2', displayName: 'Pjesa 2të - 1x2', ...b365, values: [v('1', 3.9), v('x', 2.6), v('2', 2.1)] },
  { id: 21005, code: 'DSh', displayName: 'Dopio Shans', ...b365, values: [v('1x', 1.95), v('12', 1.3), v('x2', 1.2)] },
  { id: 21009, code: 'BSB', displayName: "Barazim S'ka Bast", ...b365, values: [v('1', 3.2), v('2', 1.33)] },
  { id: 21018, code: 'TG_L/P', displayName: 'Totali Golave - Lart / Poshtë', ...b365, values: [
    v('over|s1.5', 1.3), v('under|s1.5', 3.4), v('over|s2', 1.6), v('under|s2', 2.3), v('over|s2.5', 1.9), v('under|s2.5', 1.9), v('over|s3.5', 3.2), v('under|s3.5', null)] },
  { id: 21054, code: 'P1_TG_L/P', displayName: 'Pjesa 1rë - Totali Golave - Lart / Poshtë', ...b365, values: [v('over|s0.5', 1.4), v('under|s0.5', 2.9)] },
  { id: 21725, code: 'E1_TG_L/P', displayName: 'Ekipi 1 - Totali Golave - Lart / Poshtë', ...b365, values: [v('over|s0.5', 1.5), v('under|s0.5', 2.5)] },
  { id: 21714, code: 'E2_TG_L/P', displayName: 'Ekipi 2 - Totali Golave - Lart / Poshtë', ...b365, values: [v('over|s1.5', 1.7), v('under|s1.5', 2.1)] },
  { id: 21007, code: 'ShDE', displayName: 'Shënojnë Të Dy Ekipet', ...b365, values: [v('yes', 1.75), v('no', 2.0)] },
  { id: 21493, code: 'P1_ShDE', displayName: 'Pjesa 1rë - Shënojnë Të Dy Ekipet', ...b365, values: [v('yes', 4.0), v('no', 1.2)] },
  { id: 21500, code: 'P2_ShDE', displayName: 'Pjesa 2të - Shënojnë Të Dy Ekipet', ...b365, values: [v('yes', 3.0), v('no', 1.35)] },
  { id: 21019, code: 'TG_T/Ç', displayName: 'Totali Golave - Tek / Çift', ...b365, values: [v('odd', 1.83), v('even', 1.83)] },
  { id: 21708, code: 'RS', displayName: 'Rezultat i Sakte', ...b365, values: [v('1:0', 9), v('2:1', 11), v('1:1', 7), v('0:2', 8), v('3:3', null)] },
  { id: 21769, code: 'RSP1', displayName: 'Rezultati i Sakte ne pjese te pare', ...b365, values: [v('0:0', 3), v('1:0', 5), v('0:1', 4)] },
  { id: 21012, code: 'P1/KP', displayName: 'Pjesa 1rë / Koha E Plotë', ...b365, values: [v('1/1', 7), v('x/1', 9), v('x/x', 5), v('0/2', 2), v('2/2', 3)] },
  { id: 21011, code: 'HA', displayName: 'Handikap Aziatik', ...b365, values: [v('1|s-0.5', 2.3), v('2|s-0.5', 1.6), v('1|s0.25', 1.5), v('2|s0.25', 2.4),
    v('1|s1.25 (0-2)', 1.85), v('2|s1.25 (0-2)', 1.95)] }, // the last pair is a LIVE line (current score inside): never taken
  { id: 21735, code: '1x2&ShDE', displayName: '1x2 & Shënojnë Të Dy Ekipet', ...b365, values: [v('1&yes', 5.5), v('1&no', 7), v('x&yes', 4.4), v('x&no', 9), v('2&yes', 3.6), v('2&no', 2.5)] },
  // not converted: no settlement rule we trust for them (order of goals / corners, minutes, European handicap, exact team goals)
  { id: 21494, code: 'EShF', displayName: 'Ekipi Që Shënon I Fundit', ...b365, values: [v('1', 3.4), v('2', 1.3), v('none', 9)] },
  { id: 22043, code: 'EGP5GK', displayName: 'Ekip Që Godet I Pari 5 Goditje Këndore', ...b365, values: [v('1', 4.78), v('2', 1.08), v('neither', 6.52)] },
  { id: 21004, code: 'H', displayName: 'Handikap', ...b365, values: [v('1|s1:0', 2.38), v('x|s1:0', 3.2), v('2|s1:0', 2.75)] },
  { id: 21208, code: 'E1_NSTG', displayName: 'Ekipi 1 - Numri I Saktë I Totalit Të Golave', ...b365, values: [v('0', 2.5), v('1', 2.5)] },
  { id: 21748, code: 'TGK_3Z', displayName: 'Totali Goditjeve Këndore - 3 Zgjedhje', ...b365, values: [v('over|s10', 1.99), v('exactly|s10', 6), v('under|s10', 2.37)] },
  // corners (Bet365) and a corner total of their model
  { id: 21128, code: 'TGK_L/P', displayName: 'Totali Goditjeve Këndore - Lart / Poshtë', ...b365, values: [v('over|s9.5', 2.27), v('under|s9.5', 1.52)] },
  { id: 21235, code: 'FPMN', displayName: 'Fiton Pjesën E Mbetur Të Ndeshjes', ...model, values: [v('1|s0:2', 3.07), v('x|s0:2', 3.41), v('2|s0:2', 1.07)] },
];
// a model-priced copy of a Bet365 market: the Bet365 one always wins
const modelDouble = { id: 777, code: '1x2', displayName: '1x2', ...model, values: [v('1', 9), v('x', 9), v('2', 9)] };
const modelOnly = { id: 778, code: 'P2_ShDE', displayName: 'Pjesa 2të - Shënojnë Të Dy Ekipet', ...model, values: [v('yes', 2.9), v('no', 1.4)] };

// What each market means, independently of our settlement code. sel = the option text on our board.
const sign = (h, a) => (h > a ? '1' : a > h ? '2' : 'X');
const TRUTH = {
  'Rezultat Final': (s, g) => s === sign(g.h, g.a),
  'Rezultat Final Pjesa 1': (s, g) => s === sign(g.hh, g.ha),
  'Rezultat Final Pjesa 2': (s, g) => s === sign(g.h - g.hh, g.a - g.ha),
  'Dopio Shans': (s, g) => s.includes(sign(g.h, g.a)),
  'Barazimi = Rimbursim': (s, g) => (g.h === g.a ? 'VOID' : s === sign(g.h, g.a)),
  'Totali i Golave': (s, g) => ou(s, g.h + g.a),
  'Totali i Golave Pjesa 1': (s, g) => ou(s, g.hh + g.ha),
  'Totali i Golave Pritesi': (s, g) => ou(s, g.h),
  'Totali i Golave Udhetuesi': (s, g) => ou(s, g.a),
  'Gol/JoGol': (s, g) => (s === 'Gol') === (g.h > 0 && g.a > 0),
  'Gol/JoGol Pjesa 1': (s, g) => (s === 'Gol') === (g.hh > 0 && g.ha > 0),
  'Gol/JoGol Pjesa 2': (s, g) => (s === 'Gol') === (g.h - g.hh > 0 && g.a - g.ha > 0),
  'Totali Golave - Tek / Çift': (s, g) => (s === 'Tek') === ((g.h + g.a) % 2 === 1),
  'Rezultati i Sakte': (s, g) => s === `${g.h}:${g.a}`,
  'Rezultati i Sakte Pjesa 1': (s, g) => s === `${g.hh}:${g.ha}`,
  'HT/FT': (s, g) => s === `${sign(g.hh, g.ha)}/${sign(g.h, g.a)}`,
  'Handikap': (s, g) => { const [side, line] = s.split(' '); const d = (side === '1' ? g.h - g.a : g.a - g.h) + Number(line); return ah(d); },
  'Rezultat Final & Gol/JoGol': (s, g) => { const [r, b] = s.split(' & '); return r === sign(g.h, g.a) && (b === 'Gol') === (g.h > 0 && g.a > 0); },
};
function ou(sel, total) { const [side, p] = sel.split(' '); return side === 'Lart' ? total > Number(p) : total < Number(p); }
// Asian line on a goal difference (quarter lines split in two halves)
function ah(d) {
  const q = Math.round(d * 4) % 2 !== 0; // quarter line: average of the two neighbours
  if (q) { const a = ah(d - 0.25), b = ah(d + 0.25); if (a === b) return a; return [a, b].includes(false) ? 'HALF_LOST' : 'HALF_WON'; }
  return d > 0 ? true : d < 0 ? false : 'VOID';
}
const SCORES = [[2, 1, 1, 0], [1, 1, 0, 1], [0, 2, 0, 0], [0, 0, 0, 0], [3, 3, 2, 0], [1, 0, 1, 0], [2, 2, 0, 2]].map(([h, a, hh, ha]) => ({ h, a, hh, ha }));

describe('1-3plus: every market they show, converted only where our settlement decides it right', async () => {
  vi.resetModules();
  vi.doMock('../server/db.js', () => ({ pool: { query: async () => ({ rows: [] }) }, default: { query: async () => ({ rows: [] }) } }));
  const { convertBets, injectTp, marketFamily } = await import('../server/providers/threeplus/markets.js');
  const { mapEventToMatch } = await import('../server/oddsUtils.js');
  const { determineLegOutcome } = await import('../server/matchSettlement.js');
  const { describeMarket } = await import('../server/marketRules.js');

  const ev = { id: 'm1', home_team: 'UE Sant Andreu', away_team: 'Valencia CF', bookmakers: [{ title: 'LondonPro365', markets: [] }] };
  const board = (e) => mapEventToMatch({ id: 'm1', raw_json: JSON.stringify(e), home_team: e.home_team, away_team: e.away_team, start_time: new Date(Date.now() + 86400000).toISOString(), status: 'UPCOMING' });

  it('Bet365 only by default; converts exactly the known markets', () => {
    const c = convertBets(bets);
    expect(c.main.map((m) => m.label).sort()).toEqual(Object.keys(TRUTH).sort());
    expect(c.corners.map((m) => m.label)).toEqual(['Kornera Lart/Poshtë']);
    expect(c.main.every((m) => m.source === '1-3plus(bet365)')).toBe(true);
    // live Asian line, whole goal lines, one-sided lines, missing scores: not there
    const ahM = c.main.find((m) => m.label === 'Handikap');
    expect(ahM.outcomes.map((o) => o.name)).toEqual(['1 -0.5', '2 +0.5', '1 +0.25', '2 -0.25']);
    expect(c.main.find((m) => m.label === 'Totali i Golave').outcomes.map((o) => `${o.name} ${o.point}`)).toEqual(['Lart 1.5', 'Poshtë 1.5', 'Lart 2.5', 'Poshtë 2.5']);
    expect(c.main.find((m) => m.label === 'Rezultati i Sakte').outcomes.map((o) => o.name)).toEqual(['1:0', '2:1', '1:1', '0:2']);
    expect(c.main.find((m) => m.label === 'HT/FT').outcomes.map((o) => o.name)).toEqual(['1/1', 'X/1', 'X/X', '2/2']); // '0/2' is not a sign
  });

  it('model markets only when allowed, marked, and never over a Bet365 one', () => {
    expect(convertBets([...bets, modelOnly]).main.some((m) => m.label === 'Gol/JoGol Pjesa 2' && m.source !== '1-3plus(bet365)')).toBe(false);
    const withModel = convertBets([modelDouble, ...bets.filter((b) => b.code !== 'P2_ShDE'), modelOnly], { allowModel: true });
    expect(withModel.main.find((m) => m.label === 'Rezultat Final')).toMatchObject({ source: '1-3plus(bet365)', outcomes: [{ name: '1', price: 4.29 }, { name: 'X', price: 3.67 }, { name: '2', price: 1.8 }] });
    expect(withModel.main.find((m) => m.label === 'Gol/JoGol Pjesa 2')).toMatchObject({ source: '1-3plus(model)' });
    expect(withModel.main.some((m) => /pjes.n e mbetur/i.test(m.label))).toBe(false); // FPMN: no rule, not converted even from the model
  });

  it('a fixed market with a closed side is not offered at all', () => {
    const c = convertBets([{ code: '1x2', ...b365, values: [v('1', 21), v('x', 13), v('2', null)] }, { code: 'DSh', ...b365, values: [v('1x', 9), v('12', null), v('x2', null)] }]);
    expect(c.main).toEqual([]);
  });

  it('on the board every converted market auto-settles, and settles to what it means, for every score', () => {
    const c = convertBets(bets);
    const { ev: filled } = injectTp(ev, c);
    const m = board(filled);
    let checked = 0;
    for (const market of m.markets.filter((x) => /^x3p_/.test(x.marketKey) && !/corners|cards/.test(x.marketKey))) {
      expect(describeMarket(market.id, market.name).autoSettles, market.name).toBe(true);
      const truth = TRUTH[market.name];
      expect(truth, market.name).toBeTypeOf('function');
      for (const o of market.options) {
        for (const g of SCORES) {
          const leg = { market_id: market.id, market_name: market.name, selection_id: o.id, selection_name: o.name, match_home: ev.home_team, match_away: ev.away_team };
          const got = determineLegOutcome(leg, { winner: g.h > g.a ? 'HOME' : g.a > g.h ? 'AWAY' : 'DRAW', totalGoals: g.h + g.a, bothScored: g.h > 0 && g.a > 0, homeScore: g.h, awayScore: g.a, htHome: g.hh, htAway: g.ha });
          const want = truth(o.name, g);
          const expected = want === true ? 'WON' : want === false ? 'LOST' : want;
          expect(`${market.name} | ${o.name} | ${g.h}-${g.a} (${g.hh}-${g.ha}) -> ${got}`).toBe(`${market.name} | ${o.name} | ${g.h}-${g.a} (${g.hh}-${g.ha}) -> ${expected}`);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(300);
  });

  it('never a second price for something LondonPro365 already has', () => {
    const london = { ...ev, bookmakers: [{ title: 'LondonPro365', markets: [
      { key: 'l_1', label: '1X2', outcomes: [{ name: '1', price: 4 }, { name: 'X', price: 3.5 }, { name: '2', price: 1.9 }] },
      { key: 'l_2', label: 'Totali', outcomes: [{ name: 'Lart', price: 1.9, point: 2.5 }, { name: 'Poshtë', price: 1.9, point: 2.5 }] },
      { key: 'l_3', label: 'Gol/JoGol', outcomes: [{ name: 'Gol', price: 1.8 }, { name: 'JoGol', price: 1.9 }] },
      { key: 'l_4', label: 'Pjesa e Pare 1X2', outcomes: [{ name: '1', price: 4 }, { name: 'X', price: 2 }, { name: '2', price: 3 }] },
      { key: 'l_5', label: 'Numri i Golave Valencia CF', outcomes: [{ name: 'Lart', price: 2, point: 1.5 }, { name: 'Poshtë', price: 1.7, point: 1.5 }] },
    ] }] };
    const { ev: out, summary } = injectTp(london, convertBets(bets));
    const labels = out.bookmakers[0].markets.filter((x) => /^x3p_/.test(x.key)).map((x) => x.label);
    for (const gone of ['Rezultat Final', 'Totali i Golave', 'Gol/JoGol', 'Rezultat Final Pjesa 1', 'Totali i Golave Udhetuesi']) expect(labels).not.toContain(gone);
    for (const kept of ['Rezultat Final Pjesa 2', 'Totali i Golave Pjesa 1', 'Totali i Golave Pritesi', 'Dopio Shans', 'Kornera Lart/Poshtë']) expect(labels).toContain(kept);
    expect(summary.skippedFamilies).toBe(5);
    expect(marketFamily({ key: 'x3p_totals_home', label: 'Totali i Golave Pritesi' }, london)).toBe('team_totals||home');
  });

  it('a new run replaces the old markets: what they stopped showing disappears', () => {
    const first = injectTp(ev, convertBets(bets)).ev;
    const second = injectTp(first, convertBets(bets.filter((b) => b.code !== 'DSh'))).ev;
    const keys = second.bookmakers[0].markets.map((x) => x.key);
    expect(keys).not.toContain('x3p_dc');
    expect(keys.filter((k) => k === 'x3p_1x2')).toHaveLength(1);
  });
});

describe('1-3plus card markets as they arrive (Bournemouth - Coventry, 18.12.2026)', async () => {
  const { convertBets } = await import('../server/providers/threeplus/markets.js');
  const b = { _v7: true, _b365: true };
  const ou = (pairs) => pairs.flatMap(([l, o, u]) => [{ value: `over|s${l}`, odd: String(o) }, { value: `under|s${l}`, odd: String(u) }]);
  it('total, home, away and yellow-only are four different markets', () => {
    const c = convertBets([
      { code: 'TKaV_L/P', displayName: 'Totali Kartonave Të Verdhë - Lart / Poshtë', ...b, values: ou([[3.5, 1.8, 1.9], [2, 1.2, 4]]) },
      { code: 'TKa_L/P', displayName: 'Totali Kartonave - Lart / Poshtë', ...b, values: ou([[3.5, 1.7, 2.0]]) },
      { code: 'E1_TKa_L/P', displayName: 'Ekipi 1 - Totali Kartonave - Lart / Poshtë', ...b, values: ou([[1.5, 1.9, 1.8]]) },
      { code: 'E2_TKa_L/P', displayName: 'Ekipi 2 - Totali Kartonave - Lart / Poshtë', ...b, values: ou([[1.5, 2.1, 1.65]]) },
    ]);
    expect(c.cards.map((m) => `${m.key}=${m.label}:${m.outcomes[0].price}`).sort()).toEqual([
      'x3p_cards_away=Udhetuesi Kartona:2.1', 'x3p_cards_home=Pritesi Kartona:1.9', 'x3p_cards_total=Lart/Poshtë Kartona:1.7', 'x3p_yellow_total=Kartona të Verdhë Lart/Poshtë:1.8']);
  });
});
