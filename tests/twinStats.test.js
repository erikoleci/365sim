import { describe, it, expect } from 'vitest';
import { loadMatchStats, determineLegOutcome } from '../server/matchSettlement.js';

// Inter - Torino 13.12: the two provider records of the fixture each logged only part of the cards.
const START = new Date('2026-12-13T14:00:00.000Z').toISOString();
const ROWS = {
  'l365-A': { id: 'l365-A', home_team: 'Inter', away_team: 'Torino', start_time: START },
  'l365-B': { id: 'l365-B', home_team: 'Inter', away_team: 'Torino', start_time: START },
  'l365-C': { id: 'l365-C', home_team: 'Lecce', away_team: 'Parma', start_time: START }, // a different fixture at the same kick-off
};
// aggregated like loadEventCounters' query: type, team, half, total (max detail), n
const EVENTS = {
  'l365-C': [{ type: 'YELLOW_CARD', team: 'away', half: 2, total: 2, n: 2 }, { type: 'RED_CARD', team: 'away', half: 2, total: 1, n: 1 }],
  'l365-A': [{ type: 'YELLOW_CARD', team: 'away', half: 2, total: 2, n: 2 }, { type: 'RED_CARD', team: 'away', half: 2, total: 1, n: 1 }],
  'l365-B': [{ type: 'YELLOW_CARD', team: 'away', half: 2, total: 1, n: 1 }, { type: 'RED_CARD', team: 'away', half: 2, total: 1, n: 1 }, { type: 'YELLOW_CARD', team: 'home', half: 2, total: 1, n: 1 }],
};
// the card events with names, in order: only the catalogue record carries the player names
const NAMED = {
  'l365-A': [{ type: 'YELLOW_CARD', team: 'away', player: 'Pietro Comuzzo', detail: '1' }, { type: 'YELLOW_CARD', team: 'away', player: 'Ignazio Abate', detail: '2' }, { type: 'RED_CARD', team: 'away', player: 'Pietro Comuzzo', detail: '1' }],
  'l365-B': [{ type: 'YELLOW_CARD', team: 'away', player: '', detail: '1' }, { type: 'RED_CARD', team: 'away', player: '', detail: '1' }, { type: 'YELLOW_CARD', team: 'home', player: '', detail: '1' }],
};
const fakeClient = (twins = true) => ({
  async query(sql, params = []) {
    if (sql.includes('ORDER BY created_at, id') && sql.includes("'YELLOW_CARD','RED_CARD'")) return { rows: NAMED[params[0]] || [] };
    if (sql.includes('FROM live_statistics')) return { rows: [] };
    if (sql.includes('GROUP BY type, team, half')) return { rows: EVENTS[params[0]] || [] };
    if (sql.includes('SELECT 1 FROM match_events')) return { rows: EVENTS[params[0]] ? [{}] : [] };
    if (sql.includes("type = 'PENALTY'")) return { rows: [] };
    if (sql.includes('FROM matches_cache WHERE id = $1')) return { rows: ROWS[params[0]] ? [ROWS[params[0]]] : [] };
    if (sql.includes('FROM matches_cache WHERE id <> $1')) return { rows: twins ? Object.values(ROWS).filter((r) => r.id !== params[0]) : [] };
    return { rows: [] };
  },
});

describe('loadMatchStats over the twin records of one fixture', () => {
  it('counts the cards of both records together (4, not 3)', async () => {
    const a = await loadMatchStats(fakeClient(), 'l365-A');
    expect(a.cardsHome + a.cardsAway).toBe(4);
    expect(a.yellowHome).toBe(1);
    expect(a.yellowAway).toBe(2);
    expect(a.redAway).toBe(1);
    const b = await loadMatchStats(fakeClient(), 'l365-B');
    expect(b.cardsHome + b.cardsAway).toBe(4);
  });
  it('a different match at the same kick-off is never merged in', async () => {
    const c = await loadMatchStats(fakeClient(), 'l365-C');
    expect(c.cardsHome + c.cardsAway).toBe(3);
  });
  it('Inter - Torino settles over 4.5 cards as WON: 3 yellows + Comuzzo\'s second-yellow red (2) = 5', async () => {
    const stats = await loadMatchStats(fakeClient(), 'l365-B'); // the in-play record has no names: the catalogue record's names still count
    expect(stats.redSecondAway).toBe(1);
    const leg = (sel) => ({ market_id: 'x', market_name: 'Lart/Poshtë Kartona', selection_id: sel, selection_name: sel });
    const ctx = { homeScore: 3, awayScore: 3, winner: 'DRAW', totalGoals: 6, bothScored: true, stats };
    expect(determineLegOutcome(leg('Lart 4.5'), ctx)).toBe('WON');
    expect(determineLegOutcome(leg('Lart 5.5'), ctx)).toBe('LOST');
  });
});
