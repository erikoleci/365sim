import { describe, it, expect } from 'vitest';
import { loadMatchStats, determineLegOutcome } from '../server/matchSettlement.js';

// Madryn - Colon 19.12: counter 1-8, Flashscore 1-8, event log 1-9 (a phantom corner logged in the break). "Over 9.5" was paid.
const fakeClient = ({ stats, events, fs, twins = [] }) => ({
  async query(sql, params = []) {
    if (sql.includes('FROM fs_match_stats')) return { rows: fs ? [fs] : [] };
    if (sql.includes("'YELLOW_CARD','RED_CARD'") && sql.includes('ORDER BY created_at, id')) return { rows: [] };
    if (sql.includes('FROM live_statistics')) return { rows: stats ? [stats] : [] };
    if (sql.includes('GROUP BY type, team, half')) return { rows: events || [] };
    if (sql.includes('SELECT 1 FROM match_events')) return { rows: (events || []).length ? [{}] : [] };
    if (sql.includes("type = 'PENALTY'")) return { rows: [] };
    if (sql.includes('FROM matches_cache WHERE id = $1')) return { rows: [{ id: params[0], home_team: 'Madryn', away_team: 'Colon', start_time: new Date('2026-12-19T20:30:00Z').toISOString() }] };
    if (sql.includes('FROM matches_cache WHERE id <> $1')) return { rows: twins };
    return { rows: [] };
  },
});
const ev = (home, away) => [
  { type: 'CORNER', team: 'home', half: 1, total: home, n: home },
  { type: 'CORNER', team: 'away', half: 1, total: away, n: away },
];
const counters = (h, a) => ({ corners_home: h, corners_away: a, cards_home: 0, cards_away: 0, yellow_home: 0, yellow_away: 0, red_home: 0, red_away: 0 });
const fsRow = (h, a) => ({ corners_home: h, corners_away: a, yellow_home: 0, yellow_away: 0, red_home: 0, red_away: 0 });
const leg = (sel) => ({ market_id: 'x', market_name: 'Lart/Poshtë Korne Totali', selection_name: sel, selection_id: sel });
const ctx = (stats) => ({ homeScore: 3, awayScore: 2, winner: 'HOME', totalGoals: 5, stats, teams: { home: 'Madryn', away: 'Colon' } });

describe('corner totals settle on what two sources agree on', () => {
  it('counter 9 + Flashscore 9 beat a log with 10: over 9.5 is not won', async () => {
    const st = await loadMatchStats(fakeClient({ stats: counters(1, 8), events: ev(1, 9), fs: fsRow(1, 8) }), 'm1');
    expect(st.cornersHome + st.cornersAway).toBe(9);
  });
  it('without Flashscore a log above the counter is in doubt: the totals are withheld', async () => {
    const st = await loadMatchStats(fakeClient({ stats: counters(1, 8), events: ev(1, 9) }), 'm1');
    expect(st.cornersHome).toBeNull(); expect(st.cornersAway).toBeNull();
  });
  it('a log BELOW the counter is just incomplete: the counter stands', async () => {
    const st = await loadMatchStats(fakeClient({ stats: counters(5, 4), events: ev(4, 4) }), 'm1');
    expect([st.cornersHome, st.cornersAway]).toEqual([5, 4]);
  });
  it('stale counter after a restart: log and Flashscore agree -> log value', async () => {
    const st = await loadMatchStats(fakeClient({ stats: counters(10, 5), events: ev(11, 6), fs: fsRow(11, 6) }), 'm1');
    expect([st.cornersHome, st.cornersAway]).toEqual([11, 6]);
  });
  it('counter, log and Flashscore all different -> withheld', async () => {
    const st = await loadMatchStats(fakeClient({ stats: counters(1, 5), events: ev(1, 9), fs: fsRow(1, 7) }), 'm1');
    expect(st.cornersHome).toBeNull();
  });
  it('a corner leg stays open (null) while the totals are withheld', async () => {
    const st = await loadMatchStats(fakeClient({ stats: counters(1, 8), events: ev(1, 9) }), 'm1');
    expect(determineLegOutcome(leg('Lart 9.5'), ctx(st))).toBeNull();
  });
  it('the agreed 9 corners make over 9.5 LOST and under 9.5 WON', async () => {
    const st = await loadMatchStats(fakeClient({ stats: counters(1, 8), events: ev(1, 9), fs: fsRow(1, 8) }), 'm1');
    expect(determineLegOutcome(leg('Lart 9.5'), ctx(st))).toBe('LOST');
    expect(determineLegOutcome(leg('Poshtë 9.5'), ctx(st))).toBe('WON');
  });
  it('a single source (no counter, no Flashscore) changes nothing: the log settles as before', async () => {
    const st = await loadMatchStats(fakeClient({ stats: null, events: ev(3, 4) }), 'm1');
    expect([st.cornersHome, st.cornersAway]).toEqual([3, 4]);
  });
});
