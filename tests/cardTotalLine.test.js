import { describe, it, expect } from 'vitest';
import { buildEvent, withCardLine } from '../server/london365/markets.js';
import { mapEventToMatch } from '../server/oddsUtils.js';

// Juventus - Sassuolo 3.12: the live feed sends "Lart/Poshtë Kartona" with the bare options "Lart" / "Poshte" and the
// line in special_value. Without the line the market could not be verified in play and the card tab never showed.
const rows = (sv) => [
  { coefId: '1', coef: 2, option: 'Lart', marketId: '6605', marketName: 'Lart/Poshtë Kartona', category: 'Kartona', specialValue: sv },
  { coefId: '2', coef: 1.727, option: 'Poshte', marketId: '6605', marketName: 'Lart/Poshtë Kartona', category: 'Kartona', specialValue: sv },
];

describe('card totals line from special_value', () => {
  it('puts the line into the option name', () => {
    expect(withCardLine('Lart/Poshtë Kartona', 'Lart', '2.5')).toBe('Lart 2.5');
    expect(withCardLine('Lart/Poshtë Kartona', 'Poshte', 3.5)).toBe('Poshte 3.5');
    expect(withCardLine('Lart/Poshtë Kartona', 'Lart', '2,5')).toBe('Lart 2.5');
  });
  it('leaves everything else alone', () => {
    expect(withCardLine('Lart/Poshtë Kartona', 'Lart', null)).toBe('Lart');          // no line: stays closed
    expect(withCardLine('Lart/Poshtë Kartona', 'Lart', 'abc')).toBe('Lart');
    expect(withCardLine('Lart/Poshtë Kartona', 'Over 1.5', '2.5')).toBe('Over 1.5');  // already carries a line
    expect(withCardLine('Lart/Poshtë Korne', 'Lart', '9.5')).toBe('Lart');            // other markets are not touched
    expect(withCardLine('Karton i kuq', 'Po', '2.5')).toBe('Po');
  });
  it('the built event has parseable options, and the board opens them with a fresh counter', () => {
    const ev = buildEvent('5365011', 'Juventus', 'Sassuolo', new Date(Date.now() - 30 * 60000).toISOString(), rows('2.5'));
    const mk = ev.bookmakers[0].markets[0];
    expect(mk.outcomes.map((o) => o.name)).toEqual(['Lart 2.5', 'Poshte 2.5']);
    const row = {
      id: 'l365-5365011', home_team: 'Juventus', away_team: 'Sassuolo', league: 'x', status: 'LIVE', live_status: '1H',
      start_time: ev.commence_time, live_minute: '29:25', live_home_score: 1, live_away_score: 1, raw_json: JSON.stringify(ev),
      live_cards: { home: 0, away: 0, fresh: true },
    };
    const m = mapEventToMatch(row).markets.find((x) => /kartona/i.test(x.name));
    expect(m.suspended).toBe(false);
    expect(m.options.every((o) => !o.suspended)).toBe(true);
    // without any counter the market stays OPEN to the final whistle
    const closed = mapEventToMatch({ ...row, live_cards: undefined }).markets.find((x) => /kartona/i.test(x.name));
    expect(closed.suspended).toBe(false);
  });
  it('a line the cards already passed is closed (Over 0.5 with one card)', () => {
    const ev = buildEvent('1', 'A', 'B', new Date(Date.now() - 30 * 60000).toISOString(), rows('0.5'));
    const row = { id: 'l365-1', home_team: 'A', away_team: 'B', league: 'x', status: 'LIVE', live_status: '1H', start_time: ev.commence_time,
      live_minute: '29:25', live_home_score: 0, live_away_score: 0, raw_json: JSON.stringify(ev), live_cards: { home: 1, away: 0, fresh: true } };
    const m = mapEventToMatch(row).markets.find((x) => /kartona/i.test(x.name));
    expect(m.options.find((o) => o.name === 'Lart 0.5').suspended).toBe(true);
  });
});
