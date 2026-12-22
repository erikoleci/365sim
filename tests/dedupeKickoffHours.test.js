import { describe, it, expect } from 'vitest';
import { dedupeMatches } from '../server/fixtureDedupe.js';

const m = (id, start, extra = {}) => ({ id, homeTeam: 'Samsunspor', awayTeam: 'Gaziantep FK', startTime: start, status: 'UPCOMING', markets: [], ...extra });
describe('same fixture, different kick-off hours', () => {
  it('joins three records 09:00 / 13:00 / 13:00', () => {
    const out = dedupeMatches([m('a', '2026-12-20T09:00:00.000Z'), m('b', '2026-12-20T13:00:00.000Z'), m('c', '2026-12-20T13:00:00.000Z', { status: 'FINISHED' })]);
    expect(out).toHaveLength(1);
  });
  it('joins 05:50 and 09:00 of the same two clubs', () => {
    expect(dedupeMatches([m('a', '2026-12-27T05:50:00.000Z'), m('b', '2026-12-27T09:00:00.000Z')])).toHaveLength(1);
  });
  it('never joins the same two clubs on different days', () => {
    expect(dedupeMatches([m('a', '2026-12-20T13:00:00.000Z'), m('b', '2026-12-27T13:00:00.000Z')])).toHaveLength(2);
  });
  it('different clubs at the same hour stay separate', () => {
    expect(dedupeMatches([m('a', '2026-12-20T13:00:00.000Z'), m('b', '2026-12-20T13:00:00.000Z', { homeTeam: 'Besiktas', awayTeam: 'Rizespor' })])).toHaveLength(2);
  });
});
