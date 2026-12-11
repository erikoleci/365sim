import { describe, it, expect } from 'vitest';
import { analyse, openOutcomeCount } from '../scripts/diagnoze.mjs';

const NOW = Date.parse('2026-12-10T21:09:00Z');
const raw = (prices) => JSON.stringify({ bookmakers: [{ markets: [{ outcomes: prices.map((price) => ({ price })) }] }] });
const m = (id, home, away, ageS, prices, extra = {}) => ({ id, home_team: home, away_team: away, status: 'LIVE', start_time: '2026-12-10T20:00:00.000Z',
  live_minute: '51', live_minute_updated_at: ageS == null ? null : NOW - ageS * 1000, raw_json: raw(prices), ...extra });

describe('openOutcomeCount', () => {
  it('counts only real prices', () => { expect(openOutcomeCount(raw([2.1, 1, 0, 1.5]))).toEqual({ markets: 1, open: 2 }); });
  it('survives broken json', () => { expect(openOutcomeCount('{')).toEqual({ markets: 0, open: 0 }); });
});

describe('analyse', () => {
  it('a frozen catalogue copy covered by a fresh twin is not reported', () => {
    const r = analyse([m('c', 'AGF Aarhus', 'FC Twente', 666, [2]), m('t', 'AGF', 'Twente', 5, [2, 3])], NOW);
    expect(r.frozen).toEqual([]); expect(r.noOdds).toEqual([]);
  });
  it('a fresh live match with no open price is reported', () => {
    expect(analyse([m('t', 'Hapoel', 'Juventus', 4, [1, 0])], NOW).noOdds.map((x) => x.id)).toEqual(['t']);
  });
  it('a frozen record with nothing covering it is reported', () => {
    expect(analyse([m('x', 'Getafe', 'Inter Escaldes', 600, [2])], NOW).frozen.map((x) => x.id)).toEqual(['x']);
  });
  it('flags stuck LIVE records and UPCOMING past kick-off', () => {
    const rows = [m('old', 'Rodez', 'Reims', 999, [2], { start_time: '2026-12-10T10:00:00.000Z' }),
      { id: 'u', home_team: 'A', away_team: 'B', status: 'UPCOMING', start_time: '2026-12-10T20:30:00.000Z', raw_json: '{}' }];
    const r = analyse(rows, NOW, new Set(['u']));
    expect(r.stuck.map((x) => x.id)).toEqual(['old']); expect(r.notStarted.map((x) => x.id)).toEqual(['u']);
    // the same record without a pending ticket is only counted
    const r2 = analyse(rows, NOW);
    expect(r2.notStarted).toEqual([]); expect(r2.notStartedOther).toBe(1);
  });
  it('a clock standing at 45:00 during the half-time break is not reported as frozen', () => {
    expect(analyse([m('h', 'Inter Santa Tecla', 'Metapan', 464, [2], { live_minute: '45:00' })], NOW).frozen).toEqual([]);
    expect(analyse([m('h', 'Inter Santa Tecla', 'Metapan', 3000, [2], { live_minute: '45:00' })], NOW).frozen.map((x) => x.id)).toEqual(['h']);
  });
});
