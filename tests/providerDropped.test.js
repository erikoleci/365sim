import { describe, it, expect } from 'vitest';
import { isProviderDropped, noResultAfterKickoff, providerHint } from '../server/providerDropped.js';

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

describe('wider hint: no result after kick-off (Avia Swidnik - Gornik Zabrze, postponed, listed up to kick-off)', () => {
  const NOW2 = Date.parse('2026-12-01T20:00:00Z');
  const avia = { match_status: 'UPCOMING', start_time: '2026-12-01T11:00:00.000Z', fetched_at: String(Date.parse('2026-12-01T11:00:10Z')), has_live: false };
  it('flagged as no_result (not "dropped": the provider kept listing it up to kick-off)', () => {
    expect(isProviderDropped(avia, NOW2)).toBe(false);
    expect(noResultAfterKickoff(avia, NOW2)).toBe(true);
    expect(providerHint(avia, NOW2)).toBe('no_result');
  });
  it('dropped before kick-off keeps the "dropped" text', () => {
    expect(providerHint({ ...avia, fetched_at: String(Date.parse('2026-12-01T05:00:00Z')) }, NOW2)).toBe('dropped');
  });
  it('no hint when the match has live data / a result, is not UPCOMING, or kicked off less than an hour ago', () => {
    expect(providerHint({ ...avia, has_live: true }, NOW2)).toBe(null);
    expect(providerHint({ ...avia, match_status: 'FINISHED' }, NOW2)).toBe(null);
    expect(providerHint(avia, Date.parse('2026-12-01T11:30:00Z'))).toBe(null);
    expect(providerHint({ ...avia, has_live: null }, NOW2)).toBe(null);
  });
});
