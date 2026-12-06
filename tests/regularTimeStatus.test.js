import { describe, it, expect } from 'vitest';
import { isRegularTimeOverStatus } from '../server/halfTime.js';

describe('isRegularTimeOverStatus: when the 90-minute score is captured', () => {
  it('the end of the 90 minutes (api status 5) and the textual extra-time statuses', () => {
    expect(isRegularTimeOverStatus('5')).toBe(true);
    expect(isRegularTimeOverStatus(5)).toBe(true);
    expect(isRegularTimeOverStatus('ET')).toBe(true);
    expect(isRegularTimeOverStatus('extra_time')).toBe(true);
  });
  it('never earlier: first half, half-time, second half, and the codes seen after extra time', () => {
    for (const s of ['1', '3', 'HT', '2H', '7', '9', 'ended', null, undefined, '']) expect(isRegularTimeOverStatus(s)).toBe(false);
  });
});
