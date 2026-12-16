import { describe, it, expect } from 'vitest';
import { splitFill, carryFill } from '../server/providers/fillMarkets.js';
import { getBetBlockReason } from '../server/marketRules.js';

// LondonPro365's refresh vs the markets the fill providers added (1-3plus x3p_*, 1xBet x1x_*).
const ev = (markets) => ({ id: 'm1', home_team: 'UE Sant Andreu', away_team: 'Valencia CF', bookmakers: [{ title: 'LondonPro365', markets }] });
const L1x2 = { key: 'l_1', label: 'Rezultat Final', outcomes: [{ name: '1', price: 4 }, { name: 'X', price: 3.5 }, { name: '2', price: 1.9 }] };
const LTot = { key: 'l_2', label: 'Totali', outcomes: [{ name: 'Lart', price: 1.9, point: 2.5 }, { name: 'Poshtë', price: 1.9, point: 2.5 }] };
const xDc = { key: 'x3p_dc', label: 'Dopio Shans', outcomes: [{ name: '1X', price: 1.8 }, { name: '12', price: 1.3 }, { name: 'X2', price: 1.2 }] };
const xP1 = { key: 'x3p_p1_1x2', label: 'Rezultat Final Pjesa 1', outcomes: [{ name: '1', price: 4.5 }, { name: 'X', price: 2.1 }, { name: '2', price: 2.2 }] };
const xCorn = { key: 'x3p_corners_total', label: 'Kornera Lart/Poshtë', outcomes: [{ name: 'Lart', price: 2.27, point: 9.5 }, { name: 'Poshtë', price: 1.52, point: 9.5 }] };
const xYellow = { key: 'x1x_yellow_total', label: 'Kartona të Verdhë Lart/Poshtë', outcomes: [{ name: 'Lart', price: 2.2, point: 4.5 }, { name: 'Poshtë', price: 1.6, point: 4.5 }] };

describe('fill markets survive LondonPro365 refreshes before kick-off, never after', () => {
  it('splits them off so the size check / merge only sees LondonPro365', () => {
    const { clean, fill } = splitFill(ev([L1x2, xDc, LTot, xCorn]));
    expect(clean.bookmakers[0].markets.map((m) => m.key)).toEqual(['l_1', 'l_2']);
    expect(fill.map((m) => m.key)).toEqual(['x3p_dc', 'x3p_corners_total']);
  });
  it('carries them over to the fresh event before kick-off', () => {
    const { fill } = splitFill(ev([L1x2, xDc, xP1, xCorn, xYellow]));
    const out = carryFill(ev([L1x2, LTot]), fill, { upcoming: true });
    expect(out.bookmakers[0].markets.map((m) => m.key)).toEqual(['l_1', 'l_2', 'x3p_dc', 'x3p_p1_1x2', 'x3p_corners_total', 'x1x_yellow_total']);
  });
  it('drops the ones LondonPro365 now offers itself', () => {
    const { fill } = splitFill(ev([xDc, xP1, xCorn]));
    const fresh = ev([L1x2, { key: 'l_9', label: 'Pjesa e Pare 1X2', outcomes: [] }, { key: 'l_8', label: 'Kornera', outcomes: [{ name: 'Lart', price: 2, point: 10.5 }, { name: 'Poshtë', price: 1.7, point: 10.5 }] }]);
    expect(carryFill(fresh, fill, { upcoming: true }).bookmakers[0].markets.map((m) => m.key)).toEqual(['l_1', 'l_9', 'l_8', 'x3p_dc']);
  });
  it('once the match is not upcoming they are gone', () => {
    const { fill } = splitFill(ev([xDc, xCorn]));
    expect(carryFill(ev([L1x2]), fill, { upcoming: false }).bookmakers[0].markets.map((m) => m.key)).toEqual(['l_1']);
  });
  it('and in play they cannot be bet even if still stored', () => {
    const row = { id: 'm1', start_time: new Date(Date.now() - 10 * 60000).toISOString(), status: 'LIVE', home_team: 'UE Sant Andreu', away_team: 'Valencia CF', live_home_score: 0, live_away_score: 0 };
    expect(getBetBlockReason(row, { id: 'm1-x3p_dc', name: 'Dopio Shans' }, { id: '1X', name: '1X' })).toBe('PREMATCH_FILL_ONLY');
    expect(getBetBlockReason({ ...row, start_time: new Date(Date.now() + 3600000).toISOString(), status: 'UPCOMING' }, { id: 'm1-x3p_dc', name: 'Dopio Shans' }, { id: '1X', name: '1X' })).toBeNull();
  });
});

import { mapEventToMatch, isUnsignedHomeLineHandicap } from '../server/oddsUtils.js';
import { londonFamilies } from '../server/providers/threeplus/markets.js';
describe('LondonPro365 bare "Handikap" is not offered; 1-3plus fills in', () => {
  const spreads = { key: 'spreads', label: 'Handikap', outcomes: [{ name: '1 -0.25', price: 1.66 }, { name: '2 -0.25', price: 2.09 }] };
  const e = { id: 'm1', home_team: 'A', away_team: 'B', bookmakers: [{ title: 'L', markets: [spreads, { key: 'x3p_ah', label: 'Handikap', outcomes: [{ name: '1 -0.5', price: 2.3 }, { name: '2 +0.5', price: 1.6 }] }] }] };
  it('off the board (so it cannot be bet), and does not block the 1-3plus one', () => {
    expect(isUnsignedHomeLineHandicap(spreads)).toBe(true);
    const m = mapEventToMatch({ id: 'm1', raw_json: JSON.stringify(e), home_team: 'A', away_team: 'B', start_time: new Date(Date.now() + 864e5).toISOString(), status: 'UPCOMING' });
    expect(m.markets.map((x) => x.marketKey)).toEqual(['x3p_ah']);
    expect([...londonFamilies(e)].some((f) => /handicap/.test(f))).toBe(false);
  });
});

describe('LondonPro365 Asian handicaps with "1 X / 2 X" options are closed until their side is confirmed', () => {
  const mk = (key, label, names) => ({ key, label, outcomes: names.map((name, i) => ({ name, price: 1.8 + i / 10 })) });
  it('closes every such handicap, keeps the European one and the 1-3plus one', () => {
    const e = { id: 'm1', home_team: 'A', away_team: 'B', bookmakers: [{ title: 'L', markets: [
      mk('l_ah', 'Handikap Aziatik', ['1 -0.5', '2 -0.5', '1 0', '2 0']),
      mk('l_ah1', 'Handikap - Pjesa 1rë', ['1 -0.25', '2 -0.25']),
      mk('l_ah2', 'Handikap Aziatik Pjesa 2-të', ['1 -0.25', '2 -0.25']),
      mk('l_ahc', 'Handika Aziatik Korne Pj1', ['1 -0.5', '2 -0.5']),
      mk('l_eh', 'Handikap Europian', ['1 0:1', 'X 0:1', '2 0:1']),
      mk('x3p_ah', 'Handikap', ['1 -0.5', '2 +0.5']),
      mk('l_1x2', 'Rezultat Final', ['1', 'X', '2']),
    ] }] };
    const m = mapEventToMatch({ id: 'm1', raw_json: JSON.stringify(e), home_team: 'A', away_team: 'B', start_time: new Date(Date.now() + 864e5).toISOString(), status: 'UPCOMING' });
    expect(m.markets.map((x) => x.marketKey).sort()).toEqual(['l_1x2', 'l_eh', 'x3p_ah']);
  });
});
