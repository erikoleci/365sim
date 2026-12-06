import { describe, it, expect } from 'vitest';
import { holdForStoppageTime } from '../server/london365/liveSync.js';
import { endTwinVerdict } from '../server/liveTwin.js';

describe('holdForStoppageTime', () => {
  const now = 1_000_000;
  it('holds a match dropped at 89 for the first minutes', () => {
    expect(holdForStoppageTime({ liveMinute: "89'", missingSince: now - 60000, now, holdMs: 240000 })).toBe(true);
  });
  it('lets it go after the hold', () => {
    expect(holdForStoppageTime({ liveMinute: "89'", missingSince: now - 300000, now, holdMs: 240000 })).toBe(false);
  });
  it('does not hold early clocks or when off', () => {
    expect(holdForStoppageTime({ liveMinute: "66'", missingSince: now - 1000, now, holdMs: 240000 })).toBe(false);
    expect(holdForStoppageTime({ liveMinute: "89'", missingSince: now - 1000, now, holdMs: 0 })).toBe(false);
  });
});

describe('endTwinVerdict with a shifted kick-off', () => {
  it('finds the twin 15 min away with another name for one club', () => {
    const row = { id: 'a', home_team: 'Frosinone', away_team: 'Inter', start_time: '2026-12-05T17:00:00Z' };
    const twin = { id: 'b', home_team: 'Frosinone Calcio', away_team: 'FC Internazionale', start_time: '2026-12-05T16:45:12Z', status: 'LIVE', result_home: null, result_away: null };
    expect(endTwinVerdict(row, [twin]).action).toBe('wait');
  });
});
