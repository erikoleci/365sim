import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { rememberStream, getStreamUrl, safeStreamUrl, _clearStreams } from '../server/liveTv.js';

beforeEach(() => _clearStreams());
afterEach(() => { delete process.env.LIVE_TV; });

describe('Live TV stream memory', () => {
  it('keeps the provider stream url per match id and returns it', () => {
    expect(rememberStream(5417352, 'https://eu.allwatch1.xyz/stream/42769699')).toBe(true);
    expect(getStreamUrl('l365-5417352')).toBe('https://eu.allwatch1.xyz/stream/42769699');
    expect(getStreamUrl('l365-1')).toBeNull();
  });
  it('accepts only https urls on a public host without credentials', () => {
    for (const bad of ['http://a.com/x', 'javascript:alert(1)', 'https://u:p@a.com/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://intranet/x', '', null, undefined, 'not a url'])
      expect(safeStreamUrl(bad)).toBeNull();
    expect(safeStreamUrl('https://a.example.com/s/1')).toBe('https://a.example.com/s/1');
  });
  it('forgets a stream after 6 hours', () => {
    rememberStream(9, 'https://a.example.com/s/9', 1000);
    expect(getStreamUrl('l365-9', 1000 + 5 * 3600 * 1000)).not.toBeNull();
    expect(getStreamUrl('l365-9', 1000 + 7 * 3600 * 1000)).toBeNull();
  });
  it('LIVE_TV=0 switches it off', () => {
    process.env.LIVE_TV = '0';
    expect(rememberStream(7, 'https://a.example.com/s/7')).toBe(false);
    expect(getStreamUrl('l365-7')).toBeNull();
  });
});
