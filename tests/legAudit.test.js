import { describe, it, expect } from 'vitest';
import { auditLegs } from '../server/legAudit.js';

const match = (o = {}) => ({ id: 'm1', home_team: 'AFC Bournemouth', away_team: 'Hull City', status: 'FINISHED', result_home: 0, result_away: 2, ...o });
const leg = (o = {}) => ({ id: 1297, bet_id: 'b', match_id: 'm1', market_name: 'Gol/JoGol', selection_id: 'Po', selection_name: 'Po', status: 'WON', ...o });
const by = (m) => new Map([[m.id, m]]);

describe('auditLegs ("Rregullo vet")', () => {
  it('Bournemouth - Hull 5.12: "Gol/JoGol Po" closed WON, final 0-2 -> should be LOST', () => {
    const r = auditLegs([leg()], by(match()));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ legId: 1297, current: 'WON', shouldBe: 'LOST', final: '0-2' });
  });
  it('a leg that agrees with the final score is not listed', () => {
    expect(auditLegs([leg({ status: 'LOST' })], by(match()))).toEqual([]);
    expect(auditLegs([leg({ selection_id: 'Jo', selection_name: 'Jo' })], by(match()))).toEqual([]);
  });
  it('a LOST leg that the final score proves WON is listed too', () => {
    const r = auditLegs([leg({ status: 'LOST', selection_id: 'Jo', selection_name: 'Jo' })], by(match()));
    expect(r[0]).toMatchObject({ current: 'LOST', shouldBe: 'WON' });
  });
  it('open legs, unfinished matches and extra-time matches are never judged', () => {
    expect(auditLegs([leg({ status: 'PENDING' })], by(match()))).toEqual([]);
    expect(auditLegs([leg()], by(match({ status: 'LIVE' })))).toEqual([]);
    expect(auditLegs([leg()], by(match({ result_home: null, result_away: null })))).toEqual([]);
    expect(auditLegs([leg()], by(match({ rt_home: 0, rt_away: 0 })))).toEqual([]);
    expect(auditLegs([leg()], new Map())).toEqual([]);
  });
  it('a leg the rules cannot decide is left alone (player market, corners without stats)', () => {
    expect(auditLegs([leg({ market_name: 'Shenon Gol Lojtari', selection_id: 'Haaland, Erling', selection_name: 'Haaland, Erling' })], by(match()))).toEqual([]);
    expect(auditLegs([leg({ market_name: 'Total Korne', selection_id: 'Over 9.5', selection_name: 'Lart 9.5' })], by(match()))).toEqual([]);
  });
  it('totals: Over 2.5 marked WON at 0-2 is wrong, Over 1.5 WON is right', () => {
    expect(auditLegs([leg({ market_name: 'Numri i Golave në Ndeshje', selection_id: 'Lart 2.5', selection_name: 'Lart 2.5' })], by(match()))[0]).toMatchObject({ shouldBe: 'LOST' });
    expect(auditLegs([leg({ market_name: 'Numri i Golave në Ndeshje', selection_id: 'Lart 1.5', selection_name: 'Lart 1.5' })], by(match()))).toEqual([]);
  });
});

describe('auditLegs with the corner / card counters (Inter - Torino 13.12, ticket #583)', () => {
  const m = match({ id: 'm9', home_team: 'Inter', away_team: 'Torino', result_home: 3, result_away: 3 });
  const cards = (o = {}) => leg({ id: 5, match_id: 'm9', market_name: 'Lart/Poshtë Kartona', selection_id: 'Lart 3.5', selection_name: 'Lart 3.5', status: 'LOST', ...o });
  const ex = (stats) => new Map([['m9', { stats }]]);
  it('"Lart 3.5 kartona" closed LOST on 3 cards -> should be WON (3 yellows + a red = 3 + 2 = 5 cards)', () => {
    const r = auditLegs([cards()], by(m), ex({ cardsHome: 1, cardsAway: 3, yellowHome: 1, yellowAway: 2, redHome: 0, redAway: 1 }));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ legId: 5, current: 'LOST', shouldBe: 'WON' });
  });
  it('a card leg that agrees with the counters is not listed', () => {
    expect(auditLegs([cards({ status: 'WON' })], by(m), ex({ cardsHome: 1, cardsAway: 3, yellowHome: 1, yellowAway: 2, redHome: 0, redAway: 1 }))).toEqual([]);
  });
  it('without counters a card leg is left alone', () => {
    expect(auditLegs([cards()], by(m))).toEqual([]);
    expect(auditLegs([cards()], by(m), ex(undefined))).toEqual([]);
  });
});

describe('card totals: yellow 1, a red of any kind 2', () => {
  const m = match({ id: 'm9', home_team: 'Inter', away_team: 'Torino', result_home: 3, result_away: 3 });
  const l = (sel, status = 'WON', name = 'Lart/Poshtë Kartona') => leg({ id: 7, match_id: 'm9', market_name: name, selection_id: sel, selection_name: sel, status });
  // Inter - Torino: away yellows Comuzzo + Abate, Comuzzo sent off on his second yellow; home yellow Spence
  const inter = (o) => new Map([['m9', { stats: { cardsHome: 1, cardsAway: 3, yellowHome: 1, yellowAway: 2, redHome: 0, redAway: 1, redSecondHome: 0, redSecondAway: 1, ...o } }]]);
  it('Inter - Torino = 5 cards: Over 4.5 wins, Over 5.5 does not', () => {
    expect(auditLegs([l('Lart 4.5', 'LOST')], by(m), inter({}))[0]).toMatchObject({ shouldBe: 'WON' });
    expect(auditLegs([l('Lart 5.5', 'WON')], by(m), inter({}))[0]).toMatchObject({ shouldBe: 'LOST' });
    expect(auditLegs([l('Lart 4.5', 'WON')], by(m), inter({}))).toEqual([]);
  });
  it('a straight red counts 2 as well (owner 20.12): the same cards are 5, Over 4.5 wins', () => {
    expect(auditLegs([l('Lart 4.5', 'WON')], by(m), inter({ redSecondAway: 0 }))).toEqual([]);
    expect(auditLegs([l('Lart 4.5', 'LOST')], by(m), inter({ redSecondAway: 0 }))[0]).toMatchObject({ shouldBe: 'WON' });
  });
  it('team totals use the same count (away: 2 yellows + red after a second yellow = 4)', () => {
    expect(auditLegs([l('Lart 3.5', 'LOST', 'Udhetuesi Total Kartona')], by(m), inter({}))[0]).toMatchObject({ shouldBe: 'WON' });
    expect(auditLegs([l('Lart 4.5', 'WON', 'Udhetuesi Total Kartona')], by(m), inter({}))[0]).toMatchObject({ shouldBe: 'LOST' });
  });
  it('without the colour split the feed total is used', () => {
    const noSplit = new Map([['m9', { stats: { cardsHome: 1, cardsAway: 3 } }]]);
    expect(auditLegs([l('Lart 4.5', 'LOST')], by(m), noSplit)).toEqual([]);
  });
});

describe('card totals no longer depend on whether a red was a second yellow', () => {
  const m = match({ id: 'm9', home_team: 'Inter', away_team: 'Torino', result_home: 3, result_away: 3 });
  const l = (sel, status) => leg({ id: 8, match_id: 'm9', market_name: 'Lart/Poshtë Kartona', selection_id: sel, selection_name: sel, status });
  // 3 yellows + 1 red that may or may not have been a second yellow: 4 or 5 cards
  const unsure = new Map([['m9', { stats: { cardsHome: 1, cardsAway: 3, yellowHome: 1, yellowAway: 2, redHome: 0, redAway: 1, redSecondHome: 0, redSecondAway: 0, redPossibleHome: 0, redPossibleAway: 1 } }]]);
  it('1 yellow + 2 yellows + a red = 5 cards whatever the red was: Over 3.5 and 4.5 win, Over 5.5 loses', () => {
    expect(auditLegs([l('Lart 3.5', 'LOST')], by(m), unsure)[0]).toMatchObject({ shouldBe: 'WON' });
    expect(auditLegs([l('Lart 5.5', 'WON')], by(m), unsure)[0]).toMatchObject({ shouldBe: 'LOST' });
  });
  it('Over 4.5 is decided as WON (no more "left open because the red might have been a second yellow")', () => {
    expect(auditLegs([l('Lart 4.5', 'LOST')], by(m), unsure)[0]).toMatchObject({ shouldBe: 'WON' });
    expect(auditLegs([l('Lart 4.5', 'WON')], by(m), unsure)).toEqual([]);
  });
});
