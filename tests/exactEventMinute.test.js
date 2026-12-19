import { describe, it, expect } from 'vitest';
import { minuteCorrections, providerEventRows } from '../server/london365/providerEvents.js';

// Elche - Sevilla 2026-12-11: the last corner was stored at 91' (our clock), the provider dates it 94'.
const list = '2,1,1,1,1,34:00;2,1,2,2,1,50:00;2,1,3,3,1,85:30;2,1,4,4,1,89:10;2,1,5,5,1,94:10';
const rows = providerEventRows(list);
const have = [
  { id: 1, type: 'CORNER', team: 'home', detail: '1', minute: 34 },
  { id: 2, type: 'CORNER', team: 'home', detail: '2', minute: 50 },
  { id: 3, type: 'CORNER', team: 'home', detail: '3', minute: 85 },
  { id: 4, type: 'CORNER', team: 'home', detail: '4', minute: 89 },
  { id: 5, type: 'CORNER', team: 'home', detail: '5', minute: 91 },
  { id: 9, type: 'GOAL', team: 'home', detail: '1-0', minute: 10 },
];
describe('minuteCorrections', () => {
  it('replaces only the minutes that differ from the provider list', () => {
    expect(minuteCorrections(have, rows)).toEqual([{ id: 5, minute: 94 }]);
  });
  it('ignores goals, unknown events and absurd gaps', () => {
    expect(minuteCorrections([{ id: 7, type: 'GOAL', team: 'home', detail: '5', minute: 20 }], rows)).toEqual([]); // goals are never touched here
    expect(minuteCorrections([{ id: 8, type: 'CORNER', team: 'home', detail: '5', minute: 60 }], rows)).toEqual([{ id: 8, minute: 94 }]); // 34 minutes apart: same Nth corner, the provider's minute wins
    expect(minuteCorrections([{ id: 9, type: 'CORNER', team: 'home', detail: '5', minute: 20 }], rows)).toEqual([{ id: 9, minute: 94 }]); // any gap
    expect(minuteCorrections([], rows)).toEqual([]);
  });
});
