import { describe, it, expect, vi, beforeEach } from 'vitest';
const db = { match: { id: 'l365-1', home_team: 'Bayern', away_team: 'PSG', start_time: new Date(Date.now() - 100 * 60000).toISOString(), status: 'LIVE' }, stats: [] };
vi.mock('../server/db.js', () => {
  const query = async (sql, p = []) => {
    if (/FROM matches_cache/.test(sql)) return { rows: [db.match] };
    if (/INSERT INTO live_statistics/.test(sql)) { db.stats.push(p); return { rows: [] }; }
    return { rows: [] };
  };
  return { pool: { query }, default: { query } };
});
vi.mock('../server/ws.js', () => ({ getWatchedMatchIds: () => ['l365-1'], pushMatchEnded: () => {}, pushOddsChanged: () => {} }));
const { runFlashscore, __resetForTests } = await import('../server/flashscore.js');
const { fsPhaseOf, liveStatsFrom } = await import('../server/flashscoreMap.js');
const { noteFsPhase, getFsPhase, __resetFsPhaseForTests } = await import('../server/fsPhase.js');
const { fsDecision } = await import('../server/fsDecision.js');
const { getMarketClosedReason } = await import('../server/marketPeriods.js');

const now = Date.now();
const start = Date.parse(db.match.start_time);

describe('Flashscore stage -> phase', () => {
  it('maps every stage the scraper knows', () => {
    const p = (stageId, stage) => fsPhaseOf({ stageId, stage });
    expect([p(12), p(38), p(13), p(6), p(7), p(46)]).toEqual(['1H', 'HT', '2H', 'ET', 'PEN', 'BREAK']);
    expect([p(3), p(8), p(10), p(11)]).toEqual(['FT', 'FT', 'FT', 'FT']);
    expect([p(36), p(37), p(42), p(45)]).toEqual(['OTHER', 'OTHER', 'OTHER', 'OTHER']);
    expect(p(1)).toBeNull();
    expect(fsPhaseOf(null)).toBeNull();
  });
});

describe('phase memory: verified over two cycles, fresh, sticky extra time', () => {
  beforeEach(() => __resetFsPhaseForTests());
  it('one observation is not enough, two in a row are', () => {
    noteFsPhase('m', { fsId: 'f', phase: 'ET', home: 1, away: 1 }, now);
    expect(getFsPhase('m', now)).toBeNull();
    expect(getFsPhase('m', now, { verified: false }).phase).toBe('ET');
    noteFsPhase('m', { fsId: 'f', phase: 'ET', home: 1, away: 1 }, now + 90000);
    expect(getFsPhase('m', now + 90000).phase).toBe('ET');
  });
  it('information older than 5 minutes is dropped', () => {
    noteFsPhase('m', { fsId: 'f', phase: '2H' }, now); noteFsPhase('m', { fsId: 'f', phase: '2H' }, now + 1000);
    expect(getFsPhase('m', now + 6 * 60000)).toBeNull();
  });
  it('the break between the extra-time halves stays extra time; a break out of nowhere is nothing', () => {
    noteFsPhase('a', { fsId: 'f', phase: 'ET' }, now); noteFsPhase('a', { fsId: 'f', phase: 'BREAK' }, now + 1); noteFsPhase('a', { fsId: 'f', phase: 'BREAK' }, now + 2);
    expect(getFsPhase('a', now + 3).phase).toBe('ET');
    noteFsPhase('b', { fsId: 'f', phase: 'BREAK' }, now); noteFsPhase('b', { fsId: 'f', phase: 'BREAK' }, now + 1);
    expect(getFsPhase('b', now + 2).phase).toBe('OTHER');
  });
  it('remembers that penalties were played', () => {
    noteFsPhase('p', { fsId: 'f', phase: 'PEN' }, now); noteFsPhase('p', { fsId: 'f', phase: 'FT' }, now + 1); noteFsPhase('p', { fsId: 'f', phase: 'FT' }, now + 2);
    expect(getFsPhase('p', now + 3).sawPen).toBe(true);
  });
});

describe('what Flashscore means for closing', () => {
  const row = (o = {}) => ({ start_time: new Date(start).toISOString(), live_home_score: 2, live_away_score: 1, ...o });
  const fs = (o = {}) => ({ phase: 'FT', home: 2, away: 1, start, sawPen: false, ...o });
  it('finished on both sides with the same score closes, no clock involved', () => {
    expect(fsDecision(row(), fs())).toEqual({ action: 'close', home: 2, away: 1 });
    expect(fsDecision(row({ live_minute: '12:00' }), fs())).toEqual({ action: 'close', home: 2, away: 1 }); // the clock does not matter
  });
  it('a different score is never closed on (mismatch), a different fixture neither', () => {
    expect(fsDecision(row(), fs({ home: 1, away: 2 })).action).toBe('mismatch'); // ours is not behind theirs on both sides
    expect(fsDecision(row(), fs({ start: start + 3 * 3600000 })).action).toBe('none');
  });
  it('after penalties a level score of ours is accepted even when Flashscore prints the shootout', () => {
    expect(fsDecision(row({ live_home_score: 1, live_away_score: 1 }), fs({ home: 4, away: 3, sawPen: true })).action).toBe('close');
    expect(fsDecision(row({ live_home_score: 1, live_away_score: 1 }), fs({ home: 4, away: 3, sawPen: false, stageId: 11 })).action).toBe('close'); // stage 11 = after penalties, never their shootout score
    expect(fsDecision(row({ live_home_score: 1, live_away_score: 1 }), fs({ home: 4, away: 3, sawPen: false, stageId: 11 })).fromFlashscore).toBeUndefined();
  });
  it('still being played = hold; extra time / penalties = keep; nothing known = none', () => {
    for (const phase of ['1H', 'HT', '2H']) expect(fsDecision(row(), fs({ phase })).action).toBe('hold');
    for (const phase of ['ET', 'PEN']) expect(fsDecision(row(), fs({ phase })).action).toBe('keep');
    expect(fsDecision(row(), null).action).toBe('none');
    expect(fsDecision(row(), fs({ phase: 'OTHER' })).action).toBe('none');
  });
  it('the hold has an end: 5 hours after kick-off the old backstops take over', () => {
    expect(fsDecision(row(), fs({ phase: '2H' }), start + 6 * 3600000).action).toBe('none');
  });
  it('our feed stopped behind Flashscore: their score closes it; ahead or different goals do not', () => {
    expect(fsDecision(row({ live_home_score: 1, live_away_score: 1 }), fs())).toEqual({ action: 'close', home: 2, away: 1, fromFlashscore: true });
    expect(fsDecision(row({ live_home_score: 3, live_away_score: 0 }), fs()).action).toBe('mismatch');
    expect(fsDecision(row({ live_home_score: 0, live_away_score: 2 }), fs()).action).toBe('mismatch');
  });
  it('no score of ours at all: their final score, but never after penalties and, with extra time, only when the 90-minute score is captured', () => {
    expect(fsDecision(row({ live_home_score: null, live_away_score: null }), fs())).toEqual({ action: 'close', home: 2, away: 1, fromFlashscore: true });
    expect(fsDecision(row({ live_home_score: null, live_away_score: null }), fs({ sawPen: true })).action).toBe('none');
    expect(fsDecision(row({ live_home_score: null, live_away_score: null }), fs({ sawEt: true })).action).toBe('none');
    expect(fsDecision(row({ live_home_score: null, live_away_score: null, rt_home: 1, rt_away: 1 }), fs({ sawEt: true })).action).toBe('close');
    expect(fsDecision(row({ live_home_score: 1, live_away_score: 1 }), fs({ sawEt: true })).action).toBe('mismatch');
    expect(fsDecision(row({ live_home_score: 1, live_away_score: 1, rt_home: 1, rt_away: 1 }), fs({ sawEt: true })).fromFlashscore).toBe(true);
  });
});

describe('markets in extra time / penalties come from Flashscore, not from a clock', () => {
  beforeEach(() => __resetFsPhaseForTests());
  const row = { id: 'l365-9', home_team: 'A', away_team: 'B', status: 'LIVE', start_time: new Date(now - 150 * 60000).toISOString(), live_minute: '112:00', live_status: '3', live_home_score: 1, live_away_score: 1 };
  it('a clock past 105 alone closes nothing', () => {
    expect(getMarketClosedReason(row, 'Rezultat Final', now)).toBeNull();
  });
  it('verified extra time / penalties close the regular-time markets', () => {
    noteFsPhase('l365-9', { fsId: 'f', phase: 'ET' }, now); noteFsPhase('l365-9', { fsId: 'f', phase: 'ET' }, now + 1);
    expect(getMarketClosedReason(row, 'Rezultat Final', now + 2)).toBe('REGULAR_TIME_OVER');
  });
  it('a second half on Flashscore does not close anything', () => {
    noteFsPhase('l365-9', { fsId: 'f', phase: '2H' }, now); noteFsPhase('l365-9', { fsId: 'f', phase: '2H' }, now + 1);
    expect(getMarketClosedReason(row, 'Rezultat Final', now + 2)).toBeNull();
  });
});

describe('live statistics for the match page', () => {
  it('reads shots, shots on target, possession and xG', () => {
    const st = { periods: [{ period: 'Match', groups: [{ statistics: [
      { name: 'Expected goals (xG)', home_value: 1.4, away_value: 0.6 }, { name: 'Total shots', home_value: 12, away_value: 7 },
      { name: 'Shots on target', home_value: 5, away_value: 2 }, { name: 'Ball possession', home: '58%', away: '42%' }] }] }] };
    expect(liveStatsFrom(st)).toEqual({ xg: [1.4, 0.6], shots: [12, 7], shotsOnTarget: [5, 2], possession: [58, 42] });
    expect(liveStatsFrom({ periods: [] })).toBeNull();
  });
});

describe('runFlashscore: links the fixture, records the phase, fills the stats of a watched match', () => {
  beforeEach(() => { db.stats = []; __resetForTests(); __resetFsPhaseForTests(); process.env.FLASHSCORE_URL = 'http://fs:8000'; });
  const fetchImpl = async (url) => ({ ok: true, json: async () => {
    if (url.includes('/matches/statistics')) return { periods: [{ period: 'Match', groups: [{ statistics: [{ name: 'Shots on target', home_value: 4, away_value: 3 }, { name: 'Total shots', home_value: 9, away_value: 8 }] }] }] };
    if (url.includes('/matches/summary')) return { periods: [] };
    return { competitions: [{ competition: { name: 'UCL' }, matches: [{ id: 'fs1', start_time: db.match.start_time, stage: 'Extra Time', stage_id: 6, home: { name: 'Bayern' }, away: { name: 'PSG' }, home_score: 1, away_score: 1 }] }] };
  } });
  it('two cycles make extra time verified', async () => {
    await runFlashscore({ fetchImpl, now: now });
    expect(getFsPhase('l365-1', now)).toBeNull();
    await runFlashscore({ fetchImpl, now: now + 90000 });
    expect(getFsPhase('l365-1', now + 90000).phase).toBe('ET');
  });
  it('writes shots / shots on target only for a watched match', async () => {
    await runFlashscore({ fetchImpl, now });
    expect(db.stats).toHaveLength(1);
    expect(db.stats[0].slice(0, 5)).toEqual(['l365-1', 9, 8, 4, 3]);
  });
});
