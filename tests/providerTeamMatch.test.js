import { describe, it, expect } from 'vitest';
import { providerSameTeam as same } from '../server/providers/teamMatch.js';
import { findTpMatch } from '../server/providers/threeplus/markets.js';

describe('provider team names (1-3plus / 1xBet vs LondonPro365)', () => {
  it('joins the short town name to the full club name', () => {
    expect(same('La St Pierre de Milizac', 'Milizac')).toBe(true);
    expect(same('Paris Saint-Germain', 'PSG')).toBe(true);
    expect(same('UE Sant Andreu', 'Sant Andreu')).toBe(true);
  });
  it('never a different club, nor a youth / women / reserve side', () => {
    expect(same('Manchester United', 'Manchester City')).toBe(false);
    expect(same('Barcelona', 'Barcelona B')).toBe(false);
    expect(same('Lyon', 'Lyon Women')).toBe(false);
    expect(same('Ajax', 'Ajax U19')).toBe(false);
    expect(same('Le Mans', 'Le Havre')).toBe(false);
    expect(same('St Pierre', 'La St Pierre de Milizac')).toBe(false); // only filler / short words in common
  });
  it('links the 1-3plus fixture (both clubs, kick-off, one candidate)', () => {
    const k = Date.parse('2026-12-19T20:00:00Z');
    const row = { start_time: new Date(k).toISOString(), home_team: 'La St Pierre de Milizac', away_team: 'Paris Saint-Germain' };
    const list = [{ id: 'tp1', home: 'Milizac', away: 'PSG', startMs: k }, { id: 'tp2', home: 'Milizac', away: 'Brest', startMs: k }];
    expect(findTpMatch(row, list)?.id).toBe('tp1');
    expect(findTpMatch({ ...row, start_time: new Date(k + 3 * 3600000).toISOString() }, list)).toBeNull();
  });
});

describe('1-3plus link by one club + kick-off', () => {
  const k = Date.parse('2026-12-19T20:00:00Z');
  const row = { start_time: new Date(k).toISOString(), home_team: 'Stade Milizac Bretagne', away_team: 'Paris Saint-Germain' };
  it('one club matches, same side, same kick-off, its only fixture: linked', () => {
    expect(findTpMatch(row, [{ id: 'a', home: 'Milizac', away: 'PSG', startMs: k }, { id: 'b', home: 'Lens', away: 'Lille', startMs: k }])?.id).toBe('a');
  });
  it('not linked: other side, other time, two fixtures of the club, or a women / youth side', () => {
    expect(findTpMatch(row, [{ id: 'a', home: 'PSG', away: 'Milizac', startMs: k }])).toBeNull();
    expect(findTpMatch(row, [{ id: 'a', home: 'Milizac', away: 'PSG', startMs: k + 2 * 3600000 }])).toBeNull();
    expect(findTpMatch(row, [{ id: 'a', home: 'Milizac', away: 'PSG', startMs: k }, { id: 'b', home: 'Lyon', away: 'PSG', startMs: k + 3600000 }])).toBeNull();
    expect(findTpMatch(row, [{ id: 'a', home: 'Milizac Women', away: 'PSG Women', startMs: k }])).toBeNull();
    expect(findTpMatch({ ...row, away_team: 'PSG U19' }, [{ id: 'a', home: 'X', away: 'PSG U19', startMs: k }])).toBeNull();
  });
});

import { findFlashscoreMatch } from '../server/flashscoreMap.js';
describe('Flashscore link uses the same rules', () => {
  const k = Date.parse('2026-12-19T20:00:00Z');
  const row = { start_time: new Date(k).toISOString(), home_team: 'La St Pierre de Milizac', away_team: 'Paris Saint-Germain' };
  it('contained name', () => {
    expect(findFlashscoreMatch([{ id: 'f1', home: 'Milizac', away: 'PSG', start: k }], row)?.id).toBe('f1');
  });
  it('one club + kick-off, never a women side', () => {
    expect(findFlashscoreMatch([{ id: 'f1', home: 'Stade Pierre Bretagne', away: 'PSG', start: k }], row)?.id).toBe('f1');
    expect(findFlashscoreMatch([{ id: 'f1', home: 'Milizac W', away: 'PSG W', start: k }], row)).toBeNull();
  });
});

describe('women / youth / reserve sides are never the first team', () => {
  it('any spelling of women, youth, B', () => {
    for (const [a, b] of [['Barcelona', 'Barcelona W'], ['Barcelona', 'Barcelona Women'], ['Barcelona', 'Barcelona Femenino'], ['Arsenal', 'Arsenal Ladies'], ['Real Madrid', 'Real Madrid Castilla'], ['Ajax', 'Jong Ajax U21'], ['Bayern', 'Bayern II']]) expect(same(a, b), a + ' / ' + b).toBe(false);
  });
  it('the same kind of side, spelled differently, is the same', () => {
    expect(same('Barcelona W', 'Barcelona Women')).toBe(true);
    expect(same('Lyon Femenino', 'Lyon Ladies')).toBe(true);
  });
  it('one club + kick-off needs the other names to share something', () => {
    const k = Date.parse('2026-12-19T20:00:00Z');
    expect(findTpMatch({ start_time: new Date(k).toISOString(), home_team: 'Italy', away_team: 'Belgium' }, [{ id: 'x', home: 'Turkey', away: 'Belgium', startMs: k }])).toBeNull();
  });
});
