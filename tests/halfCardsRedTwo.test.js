import { describe, it, expect } from 'vitest';
import { determineLegOutcome } from '../server/matchSettlement.js';

// Home: 1 yellow + 1 straight red in the first half, 1 yellow in the second. Away: 1 yellow in the second half.
// Whole match: yellow home 2, away 1, red home 1. Provider totals (yellow + red): home 3, away 1. HT snapshot: home 2 (1 yellow + 1 red).
const base = {
  winner: 'DRAW', totalGoals: 0, bothScored: false, homeScore: 0, awayScore: 0, htHome: 0, htAway: 0,
  stats: { yellowHome: 2, yellowAway: 1, redHome: 1, redAway: 0, cardsHome: 3, cardsAway: 1, cornersHome: 0, cornersAway: 0 },
  htStats: { cardsHome: 2, cardsAway: 0, redHome: 1, redAway: 0, cornersHome: 0, cornersAway: 0 },
};
const leg = (market_name, sel) => ({ market_id: '', market_name, selection_id: sel, selection_name: sel, match_home: 'Alfa', match_away: 'Beta' });
const out = (m, s, c = base) => determineLegOutcome(leg(m, s), c);

describe('half card markets use yellow 1 / any red 2', () => {
  it('first half: 1 yellow + 1 red = 3 cards, not 2', () => {
    expect(out('Pjesa 1 Kartona', 'Lart 2.5')).toBe('WON');
    expect(out('Pjesa 1 Kartona', 'Poshtë 2.5')).toBe('LOST');
  });
  it('second half: 2 yellows = 2 cards', () => {
    expect(out('Pjesa 2 Kartona', 'Lart 2.5')).toBe('LOST');
    expect(out('Pjesa 2 Kartona', 'Poshtë 2.5')).toBe('WON');
  });
  it('without the colour split the plain total is kept (red counts 1), nothing is invented', () => {
    const noSplit = { ...base, stats: { cardsHome: 3, cardsAway: 1, cornersHome: 0, cornersAway: 0 } };
    expect(out('Pjesa 1 Kartona', 'Lart 2.5', noSplit)).toBe('LOST');
  });
});
