import { describe, it, expect } from 'vitest';
import { sameFixtureIds } from '../server/liveTwin.js';

// Production case 2026-12-10: the ticket points at the catalogue record, the odds are refreshed on the in-play record.
const cat = { id: 'l365-5345418', home_team: 'AGF Aarhus', away_team: 'FC Twente', start_time: '2026-12-10T20:00:00.000Z' };
const live = { id: 'l365-5384778', home_team: 'AGF', away_team: 'Twente', start_time: '2026-12-10T20:00:00.000Z' };
const other = { id: 'l365-1', home_team: 'Milan', away_team: 'Sunderland', start_time: '2026-12-10T20:00:00.000Z' };
const later = { id: 'l365-5376562', home_team: 'AGF Aarhus', away_team: 'Other', start_time: '2026-12-20T13:30:00.000Z' };

describe('sameFixtureIds', () => {
  it('lists the row itself and the other record of the same fixture only', () => {
    expect(sameFixtureIds(cat, [live, other, later])).toEqual(['l365-5345418', 'l365-5384778']);
  });
  it('is just the row when nothing else matches or the date is bad', () => {
    expect(sameFixtureIds(cat, [other])).toEqual(['l365-5345418']);
    expect(sameFixtureIds({ ...cat, start_time: 'x' }, [live])).toEqual(['l365-5345418']);
  });
});
