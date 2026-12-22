import { describe, it, expect, beforeEach } from 'vitest';
import { dedupeMatches, sameFlashscoreFixture } from '../server/fixtureDedupe.js';
import { rememberFsLink, __resetFsPhaseForTests } from '../server/fsPhase.js';

const m = (id, home, away, start, extra = {}) => ({ id, homeTeam: home, awayTeam: away, startTime: start, status: 'LIVE', league: 'X', markets: [], ...extra });
const t0 = '2026-12-22T13:00:00.000Z';

describe('records linked to the same Flashscore fixture are one match', () => {
  beforeEach(() => __resetFsPhaseForTests());
  it('names the two feeds spell too differently for the name rules are joined by the Flashscore ID', () => {
    const a = m('l365-1', 'Deportivo Marino de Luanco', 'Real Avila CF B', t0);
    const b = m('l365-2', 'Marino Luanco', 'R. Avila', '2026-12-22T13:40:00.000Z');
    expect(dedupeMatches([a, b])).toHaveLength(2); // no link: the name rules do not join them
    rememberFsLink('l365-1', 'FS9'); rememberFsLink('l365-2', 'FS9');
    expect(dedupeMatches([a, b])).toHaveLength(1);
  });
  it('different Flashscore fixtures, a missing link or the same record never join', () => {
    const a = m('l365-1', 'Alpha Town', 'Beta City', t0); const b = m('l365-2', 'Gamma United', 'Delta Rovers', t0);
    rememberFsLink('l365-1', 'FS1'); rememberFsLink('l365-2', 'FS2');
    expect(sameFlashscoreFixture(a, b)).toBe(false);
    expect(dedupeMatches([a, b])).toHaveLength(2);
    expect(sameFlashscoreFixture(a, { id: 'l365-3' })).toBe(false);
    expect(sameFlashscoreFixture(a, a)).toBe(false);
  });
  it('the 6 hour window still applies (a link never joins matches days apart)', () => {
    const a = m('l365-1', 'Alpha Town', 'Beta City', t0); const b = m('l365-2', 'Alpha Town', 'Beta City', '2026-12-24T13:00:00.000Z');
    rememberFsLink('l365-1', 'FS1'); rememberFsLink('l365-2', 'FS1');
    expect(dedupeMatches([a, b])).toHaveLength(2);
  });
});
