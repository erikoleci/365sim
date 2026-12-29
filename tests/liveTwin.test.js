import { describe, it, expect } from 'vitest';
import { pickLiveTwin } from '../server/liveTwin.js';
import { rememberFsLink, __resetFsPhaseForTests } from '../server/fsPhase.js';

const row = (id, home, away, extra = {}) => ({ id, home_team: home, away_team: away, start_time: '2026-11-03T23:20:00Z', live_home_score: null, live_away_score: null, live_minute: null, ...extra });

describe('pickLiveTwin', () => {
  it('uses the shared Flashscore link when the two feeds spell both clubs differently (Al Ahly, 28.12)', () => {
    __resetFsPhaseForTests();
    const pre = row('l365-5415507', 'AL Ahly SC (EGY)', 'Al Ittihad Alexandria Club', { live_home_score: 1, live_away_score: 0, live_minute: 46, live_minute_updated_at: 1000, status: 'LIVE' });
    const live = row('l365-5420923', 'Al Ahly Cairo', 'Al Ittihad Al Sakandary', { live_home_score: 2, live_away_score: 0, live_minute: 61, live_minute_updated_at: 900000, status: 'LIVE' });
    expect(pickLiveTwin(pre, [live], 900000)).toBeNull(); // no link yet: names alone do not join them
    rememberFsLink(pre.id, 'FS1'); rememberFsLink(live.id, 'FS1');
    expect(pickLiveTwin(pre, [live], 900000)?.id).toBe('l365-5420923');
    __resetFsPhaseForTests();
  });
  it('finds the in-play record of the same fixture for a pre-match record without live data', () => {
    const pre = row('l365-1', 'AD Pasto', 'Jaguares de Cordoba');
    const live = row('l365-2', 'Deportivo Pasto FC', 'Jaguares de Cordoba', { live_home_score: 0, live_away_score: 0, live_minute: 85 });
    expect(pickLiveTwin(pre, [live])?.id).toBe('l365-2');
  });
  it('returns null when the record receives live data itself', () => {
    expect(pickLiveTwin(row('a', 'X', 'Y', { live_minute: 10 }), [row('b', 'X', 'Y', { live_minute: 10 })])).toBeNull();
  });
  it('ignores a different match and a different day', () => {
    const pre = row('l365-1', 'AD Pasto', 'Jaguares de Cordoba');
    const other = row('l365-3', 'Millonarios', 'Santa Fe', { live_minute: 40, live_home_score: 1, live_away_score: 0 });
    const nextWeek = row('l365-4', 'AD Pasto', 'Jaguares de Cordoba', { live_minute: 40, live_home_score: 1, live_away_score: 0, start_time: '2026-11-10T23:20:00Z' });
    expect(pickLiveTwin(pre, [other, nextWeek])).toBeNull();
  });
});

import { pickLiveTwin as pickFinishedTwin } from '../server/matchSettlement.js';
describe('finished twin of a leg that points at the pre-match record', () => {
  it('matches when only one club is spelled the same at the same kick-off', () => {
    const leg = { match_id: 'l365-1', match_home: 'AD Pasto', match_away: 'Jaguares de Cordoba', start_time: '2026-11-03T23:20:00Z', bet_created_at: Date.parse('2026-11-03T22:19:00Z') };
    const twin = { id: 'l365-2', home_team: 'Deportivo Pasto FC', away_team: 'Jaguares de Cordoba', start_time: '2026-11-03T23:20:00Z', status: 'FINISHED', result_home: 2, result_away: 3 };
    expect(pickFinishedTwin(leg, [twin], Date.parse('2026-11-04T05:00:00Z'))).toBe('l365-2');
  });
  it('does not match a different fixture at the same time', () => {
    const leg = { match_id: 'l365-1', match_home: 'AD Pasto', match_away: 'Jaguares de Cordoba', start_time: '2026-11-03T23:20:00Z', bet_created_at: 0 };
    const other = { id: 'l365-9', home_team: 'Millonarios', away_team: 'Santa Fe', start_time: '2026-11-03T23:20:00Z', status: 'FINISHED', result_home: 1, result_away: 0 };
    expect(pickFinishedTwin(leg, [other], Date.parse('2026-11-04T05:00:00Z'))).toBeNull();
  });
});

import { withLiveTwin, __resetLiveTwinCache } from '../server/liveTwin.js';
describe('withLiveTwin (placement sees the in-play record)', () => {
  const pre = { id: 'l365-1', home_team: 'Feyenoord', away_team: 'Inter', start_time: '2026-11-03T20:00:00Z', status: 'LIVE', live_status: null, live_minute: null, live_home_score: null, live_away_score: null, markets_json: 'M' };
  const live = { id: 'l365-2', home_team: 'Feyenoord', away_team: 'Inter Milan', start_time: '2026-11-03T20:00:00Z', status: 'LIVE', live_status: '2H', live_minute: 58, live_home_score: 0, live_away_score: 3, live_minute_updated_at: 5 };
  it('lays the live score and minute over the pre-match row and keeps its own markets', async () => {
    __resetLiveTwinCache();
    const merged = await withLiveTwin(async () => ({ rows: [live] }), pre);
    expect(merged.live_home_score).toBe(0);
    expect(merged.live_away_score).toBe(3);
    expect(merged.live_minute).toBe(58);
    expect(merged.live_source_id).toBe('l365-2');
    expect(merged.markets_json).toBe('M');
  });
  it('returns the same row when there is no twin', async () => {
    __resetLiveTwinCache();
    const merged = await withLiveTwin(async () => ({ rows: [] }), pre);
    expect(merged).toBe(pre);
  });
  it('returns the same row when the record has its own live data', async () => {
    const own = { ...pre, live_minute: 12, live_home_score: 0, live_away_score: 0 };
    expect(await withLiveTwin(async () => ({ rows: [live] }), own)).toBe(own);
  });
});

describe('finished twin through the Flashscore link', () => {
  it('links the leg to the finished record the other feed spells differently', () => {
    __resetFsPhaseForTests();
    const leg = { match_id: 'l365-5415507', match_home: 'AL Ahly SC (EGY)', match_away: 'Al Ittihad Alexandria Club', start_time: '2026-12-28T17:30:00Z', bet_created_at: Date.parse('2026-12-28T17:00:00Z') };
    const twin = { id: 'l365-5420923', home_team: 'Al Ahly Cairo', away_team: 'Al Ittihad Al Sakandary', start_time: '2026-12-28T17:30:00Z', status: 'FINISHED', result_home: 2, result_away: 0 };
    const now = Date.parse('2026-12-28T19:40:00Z');
    expect(pickFinishedTwin(leg, [twin], now)).toBeNull();
    rememberFsLink(leg.match_id, 'FS1'); rememberFsLink(twin.id, 'FS1');
    expect(pickFinishedTwin(leg, [twin], now)).toBe('l365-5420923');
    __resetFsPhaseForTests();
  });
});
