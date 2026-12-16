import { describe, it, expect, vi } from 'vitest';
vi.mock('../server/db.js', () => ({ pool: { query: async () => ({ rows: [] }) }, default: { query: async () => ({ rows: [] }) } }));
const { parseChampionships, pickChampionships, parseChampionshipMatches, findXbetMatch, convertOdds, injectMarkets, providerHas, leagueParts } = await import('../server/providers/1xbet/markets.js');
const { mapEventToMatch } = await import('../server/oddsUtils.js');
const { determineLegOutcome } = await import('../server/matchSettlement.js');
const { describeMarket } = await import('../server/marketRules.js');

// Shapes as returned by the Actor on 16.12.2026 (Arosa - Atletico Madrid, Copa del Rey).
const tabs = [
  { id: 779545097, name: 'Regular time', odds: [{ groupId: 4, name: 'Total', outcomes: [{ name: 'Over (2.5)', parameter: 2.5, odd: 1.4 }, { name: 'Under (2.5)', parameter: 2.5, odd: 2.9 }] }] },
  { id: 1, name: 'Corners', odds: [
    { groupId: 4, name: 'Total', outcomes: [
      { name: 'Over (9.5)', parameter: 9.5, odd: 1.87 }, { name: 'Under (9.5)', parameter: 9.5, odd: 1.9 },
      { name: 'Over (10)', parameter: 10, odd: 2.1 }, { name: 'Under (10)', parameter: 10, odd: 1.7 }, // whole line: skipped
      { name: 'Over (12.5)', parameter: 12.5, odd: 2.9 }, // one-sided: skipped
    ] },
    { groupId: 5, name: 'Total 1', outcomes: [{ name: 'Over (3.5)', parameter: 3.5, odd: 1.8 }, { name: 'Under (3.5)', parameter: 3.5, odd: 1.95 }] },
    { groupId: 6, name: 'Total 2', outcomes: [{ name: 'Over (5.5)', parameter: 5.5, odd: 1.75 }, { name: 'Under (5.5)', parameter: 5.5, odd: 2.0 }] },
    { groupId: 3, name: 'Handicap', outcomes: [{ name: '1 (-1.5)', parameter: -1.5, odd: 2 }] }, // not filled
  ] },
  { id: 2, name: 'Corners. 1st half', odds: [{ groupId: 4, name: 'Total', outcomes: [{ name: 'Over (4.5)', parameter: 4.5, odd: 1.9 }, { name: 'Under (4.5)', parameter: 4.5, odd: 1.9 }] }] },
  { id: 3, name: 'Yellow Cards', odds: [{ groupId: 4, name: 'Total', outcomes: [{ name: 'Over (4.5)', parameter: 4.5, odd: 1.85 }, { name: 'Under (4.5)', parameter: 4.5, odd: 1.95 }] }] },
];
const baseEv = () => ({ id: 'l365-9', home_team: 'Arosa SC', away_team: 'Atletico Madrid', sport_key: 'soccer', commence_time: '2026-12-16T20:00:00Z',
  bookmakers: [{ title: 'LondonPro365', markets: [{ key: 'h2h', outcomes: [{ name: 'Arosa SC', price: 9 }, { name: 'Draw', price: 5 }, { name: 'Atletico Madrid', price: 1.3 }] }] }] });

describe('1xBet championships and matches', () => {
  const data = [{ name: 'Spain', championships: [
    { id: 127733, name: 'Spain. La Liga', totalMatches: 22 }, { id: 119243, name: 'Spain Copa del Rey', totalMatches: 14 },
    { id: 1149187, name: 'Spain. La Liga. Alternative Matches', totalMatches: 90 }, { id: 124885, name: 'Spain. Primera Division. Women', totalMatches: 1 },
  ] }, { name: 'England', championships: [{ id: 88637, name: 'England. Premier League', totalMatches: 30 }] }];
  const champs = parseChampionships(data);
  it('reads the grouped championship list', () => {
    expect(champs.map((c) => c.id)).toEqual([127733, 119243, 1149187, 124885, 88637]);
    expect(leagueParts('l365_spain__copa_del_rey')).toEqual({ country: 'spain', name: 'copa del rey' });
  });
  it('picks the right championship for our league key (never side competitions, never women for men)', () => {
    expect(pickChampionships(champs, 'l365_spain__copa_del_rey').map((c) => c.id)).toEqual([119243]);
    expect(pickChampionships(champs, 'l365_spain__laliga').map((c) => c.id)).toEqual([127733]);
    expect(pickChampionships(champs, 'l365_england__premier_league').map((c) => c.id)).toEqual([88637]);
    expect(pickChampionships(champs, 'l365_italy__serie_a')).toEqual([]);
  });
  it('finds the match: same clubs, same order, kick-off within tolerance, exactly one; placeholders dropped', () => {
    const list = parseChampionshipMatches([
      { id: 779545097, startTimestamp: Date.parse('2026-12-16T20:00:00Z') / 1000, team1: { name: 'Arosa' }, team2: { name: 'Atletico Madrid' } },
      { id: 779540789, startTimestamp: Date.parse('2026-12-16T20:00:00Z') / 1000, team1: { name: 'Home' }, team2: { name: 'Away' } },
      { id: 779540792, startTimestamp: 1, team1: { name: 'Home (Special bets)' }, team2: { name: 'Away (Special bets)' } },
    ]);
    expect(list).toHaveLength(1);
    const row = { home_team: 'Arosa SC', away_team: 'Atletico Madrid', start_time: '2026-12-16T20:00:00Z' };
    expect(findXbetMatch(row, list)).toMatchObject({ id: 779545097 });
    expect(findXbetMatch({ ...row, start_time: '2026-12-16T22:00:00Z' }, list)).toBeNull();
    expect(findXbetMatch({ ...row, home_team: 'Atletico Madrid', away_team: 'Arosa SC' }, list)).toBeNull();
  });
});

describe('1xBet odds -> 365sim markets', () => {
  it('fills only corner / yellow-card totals, .5 lines with both sides', () => {
    const c = convertOdds(tabs);
    expect(c.corners.map((m) => m.label)).toEqual(['Kornera Lart/Poshtë', 'Pritesi Total Korneve', 'Udhetuesi Total Korneve']);
    expect(c.corners[0].outcomes).toEqual([{ name: 'Lart', price: 1.87, point: 9.5 }, { name: 'Poshtë', price: 1.9, point: 9.5 }]);
    expect(c.yellow.map((m) => m.label)).toEqual(['Kartona të Verdhë Lart/Poshtë']);
    expect(convertOdds(null)).toEqual({ corners: [], yellow: [] });
  });
  it('injects them only where LondonPro365 has nothing, and removes them once it does', () => {
    const c = convertOdds(tabs);
    const { ev, summary } = injectMarkets(baseEv(), c);
    expect(summary.added).toBe(4);
    expect(providerHas(ev, 'corners')).toBe(false); // our own markets never count as "the provider has them"
    const withProvider = JSON.parse(JSON.stringify(ev));
    withProvider.bookmakers[0].markets.push({ key: 'lart_poshte_korne_m1', label: 'Lart/Poshtë Korne Totali', outcomes: [{ name: 'Lart', price: 1.9, point: 9.5 }] });
    const again = injectMarkets(withProvider, c);
    expect(again.summary.skippedProviderHas).toEqual(['corners']);
    expect(again.ev.bookmakers[0].markets.filter((m) => m.key.startsWith('x1x_corners'))).toHaveLength(0);
    expect(again.ev.bookmakers[0].markets.filter((m) => m.key.startsWith('x1x_yellow'))).toHaveLength(1);
    // re-running replaces, never duplicates
    const twice = injectMarkets(injectMarkets(baseEv(), c).ev, c).ev;
    expect(twice.bookmakers[0].markets.filter((m) => m.key === 'x1x_corners_total')).toHaveLength(1);
  });
  it('shows on the board, is accepted by the settlement-rule guard, closed in play, and settles from the counters', () => {
    const { ev } = injectMarkets(baseEv(), convertOdds(tabs));
    const match = mapEventToMatch({ id: 'l365-9', raw_json: JSON.stringify(ev), home_team: 'Arosa SC', away_team: 'Atletico Madrid', start_time: '2026-12-16T20:00:00Z', status: 'UPCOMING' });
    const corners = match.markets.find((m) => m.name === 'Kornera Lart/Poshtë');
    expect(corners.category).toBe('Korne');
    expect(corners.options.map((o) => o.id)).toEqual(['Lart-9.5', 'Poshtë-9.5']);
    for (const label of ['Kornera Lart/Poshtë', 'Pritesi Total Korneve', 'Udhetuesi Total Korneve', 'Kartona të Verdhë Lart/Poshtë', 'Pritesi Kartona të Verdhë', 'Udhetuesi Kartona të Verdhë']) {
      const d = describeMarket('x', label);
      expect(d.autoSettles, label).toBe(true);
      expect(d.inPlay, label).toBe('blocked');
    }
    // 7 + 4 corners, 3 + 2 yellow, plus a red (a second yellow) that our plain card markets would count, the yellow-only one must not
    const stats = { cornersHome: 7, cornersAway: 4, yellowHome: 3, yellowAway: 2, redHome: 1, redAway: 0, redSecondHome: 1, cardsHome: 4, cardsAway: 2 };
    const leg = (market_name, opt) => ({ market_id: 'l365-9-x', market_name, selection_id: opt.id, selection_name: opt.name, match_home: 'Arosa SC', match_away: 'Atletico Madrid' });
    const ctx = { winner: 'HOME', totalGoals: 1, homeScore: 1, awayScore: 0, stats };
    const opt = (name, id) => match.markets.find((m) => m.name === name).options.find((o) => o.id === id);
    expect(determineLegOutcome(leg('Kornera Lart/Poshtë', opt('Kornera Lart/Poshtë', 'Lart-9.5')), ctx)).toBe('WON'); // 11 corners
    expect(determineLegOutcome(leg('Kornera Lart/Poshtë', opt('Kornera Lart/Poshtë', 'Poshtë-9.5')), ctx)).toBe('LOST');
    expect(determineLegOutcome(leg('Pritesi Total Korneve', opt('Pritesi Total Korneve', 'Lart-3.5')), ctx)).toBe('WON'); // home 7
    expect(determineLegOutcome(leg('Udhetuesi Total Korneve', opt('Udhetuesi Total Korneve', 'Lart-5.5')), ctx)).toBe('LOST'); // away 4
    expect(determineLegOutcome(leg('Kartona të Verdhë Lart/Poshtë', opt('Kartona të Verdhë Lart/Poshtë', 'Lart-4.5')), ctx)).toBe('WON'); // 5 yellow
    expect(determineLegOutcome(leg('Kartona të Verdhë Lart/Poshtë', opt('Kartona të Verdhë Lart/Poshtë', 'Lart-4.5')), { ...ctx, stats: { ...stats, yellowAway: 1 } })).toBe('LOST'); // 4 yellow: the red is not counted
    expect(determineLegOutcome(leg('Kornera Lart/Poshtë', opt('Kornera Lart/Poshtë', 'Lart-9.5')), { ...ctx, stats: undefined })).toBeNull(); // no counters: admin
  });
});
