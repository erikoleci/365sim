import { describe, it, expect } from 'vitest';
import { getMarketClosedReason } from '../server/marketPeriods.js';
import { noteProviderStatus } from '../server/london365/persist.js';
import { vi } from 'vitest';

const now = Date.now();
const row = (o) => ({ home_team: 'A', away_team: 'B', status: 'LIVE', start_time: new Date(now - 130 * 60000).toISOString(), live_home_score: 1, live_away_score: 1, live_status: '3', ...o });

describe('clock far past stoppage time = extra time (provider status codes unknown)', () => {
  it('regular-time markets close from 106\'', () => {
    expect(getMarketClosedReason(row({ live_minute: '106:00' }), 'Rezultat Final')).toBe('REGULAR_TIME_OVER');
    expect(getMarketClosedReason(row({ live_minute: '118:20' }), 'Totali i Golave')).toBe('REGULAR_TIME_OVER');
  });
  it('normal stoppage time stays open (90+5, 97, 105)', () => {
    for (const m of ['90:00', '93:40', '97:00', '105:59']) expect(getMarketClosedReason(row({ live_minute: m }), 'Rezultat Final')).toBeNull();
  });
  it('a finished match keeps its own reason; non-live rows are not touched', () => {
    expect(getMarketClosedReason(row({ status: 'FINISHED', live_minute: '110:00' }), 'Rezultat Final')).toBe('MATCH_FINISHED');
    expect(getMarketClosedReason(row({ status: 'UPCOMING', live_minute: '110:00' }), 'Rezultat Final')).toBeNull();
  });
});

describe('unknown provider status codes are logged once', () => {
  it('logs 1/2/3 never, a new code once', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    noteProviderStatus('m1', '1', '10:00'); noteProviderStatus('m1', '3', '60:00');
    noteProviderStatus('m1', '77', '100:00'); noteProviderStatus('m2', '77', '101:00');
    expect(log.mock.calls.filter((c) => String(c[0]).includes('[provider-status]')).length).toBe(1);
    log.mockRestore();
  });
});
