import { describe, it, expect } from 'vitest';
import { isProviderDropped } from '../server/providerDropped.js';

const NOW = Date.parse('2026-11-30T20:00:00Z');
const kick = Date.parse('2026-11-30T15:00:00Z');
const row = (o = {}) => ({ match_status: 'UPCOMING', start_time: new Date(kick).toISOString(), fetched_at: String(kick - 5 * 3600000), ...o });

describe('provider-dropped (postponed) hint', () => {
  it('Septemvri - Levski 30.11: last refreshed 4.5 h before kick-off, still UPCOMING -> flagged', () => {
    expect(isProviderDropped(row({ fetched_at: String(Date.parse('2026-11-30T10:28:22Z')) }), NOW)).toBe(true);
  });
  it('a match refreshed up to its kick-off (it started, lives on under a twin id) is NOT flagged', () => {
    expect(isProviderDropped(row({ fetched_at: String(kick + 8000) }), NOW)).toBe(false);
    expect(isProviderDropped(row({ fetched_at: String(kick - 10 * 60000) }), NOW)).toBe(false);
  });
  it('not flagged when it is not UPCOMING, or kick-off was less than an hour ago, or data is missing', () => {
    expect(isProviderDropped(row({ match_status: 'LIVE' }), NOW)).toBe(false);
    expect(isProviderDropped(row(), kick + 30 * 60000)).toBe(false);
    expect(isProviderDropped(row({ fetched_at: null }), NOW)).toBe(false);
    expect(isProviderDropped(row({ start_time: 'bad' }), NOW)).toBe(false);
  });
});
