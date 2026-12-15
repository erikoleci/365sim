import { describe, it, expect } from 'vitest';
import { trackClock, isRegularTimeFinished, FROZEN_AT_FULL_TIME_MS, noteFullTime, fullTimeWasSeen, forgetFullTime } from '../server/regularTimeClose.js';

const row = (o = {}) => ({ live_home_score: 1, live_away_score: 1, live_minute: "90:00'", live_status: '2H', ...o });
const MIN = 60000;

describe('regular time over while the match is still listed', () => {
  it('penalties: closes at once, whatever the clock', () => {
    expect(isRegularTimeFinished(row({ live_status: 'PEN', live_minute: '120' }), { frozenSince: Date.now() })).toBe(true);
    expect(isRegularTimeFinished(row({ live_status: 'penalties', live_minute: null }), {})).toBe(true);
  });
  it('needs a score', () => {
    expect(isRegularTimeFinished(row({ live_status: 'PEN', live_home_score: null }), {})).toBe(false);
    expect(isRegularTimeFinished(row({ live_away_score: undefined }), { frozenSince: 0 })).toBe(false);
  });
  it('a clock stuck at 90 for a long time closes it, a moving or early clock does not', () => {
    const now = 10_000_000;
    expect(isRegularTimeFinished(row(), { frozenSince: now - FROZEN_AT_FULL_TIME_MS - 1, now })).toBe(true);
    expect(isRegularTimeFinished(row(), { frozenSince: now - 3 * MIN, now })).toBe(false);
    expect(isRegularTimeFinished(row({ live_minute: "75:00'" }), { frozenSince: now - 60 * MIN, now })).toBe(false);
    expect(isRegularTimeFinished(row({ live_minute: null }), { frozenSince: 0, now })).toBe(false);
  });
  it('trackClock keeps the first time a value was seen and restarts when it changes', () => {
    const seen = new Map();
    expect(trackClock(seen, 'a', "90:00'", 100)).toBe(100);
    expect(trackClock(seen, 'a', "90:00'", 900)).toBe(100);
    expect(trackClock(seen, 'a', "90:34'", 1200)).toBe(100); // seconds keep counting, the minute is the same
    expect(trackClock(seen, 'a', "91:02'", 1500)).toBe(1500);
  });
  it("the provider's final whistle (VC 1017, clock >= 5400 s) closes at once, with a score", () => {
    noteFullTime('x', 2700); expect(fullTimeWasSeen('x')).toBe(false);
    noteFullTime('x', 5400); expect(fullTimeWasSeen('x')).toBe(true);
    expect(isRegularTimeFinished(row({ live_minute: "90:00'" }), { fullTime: true })).toBe(true);
    expect(isRegularTimeFinished(row({ live_home_score: null }), { fullTime: true })).toBe(false);
    forgetFullTime('x'); expect(fullTimeWasSeen('x')).toBe(false);
  });
});
