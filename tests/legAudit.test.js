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
