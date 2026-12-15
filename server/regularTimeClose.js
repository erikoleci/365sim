// A match that goes to PENALTIES (or whose clock stops at the end of the 90 minutes) stays in the provider's live list until the
// shootout is over, so the end detection (which waits for the match to leave the feed) kept its 90-minute tickets open
// (Bologna - Palermo 15.12: 1-1 after 90', penalties, tickets #647 #654 #656 open). The result of the 90 minutes is known the
// moment the shootout starts, and settleMatch already settles on the regular-time score, so these matches can be closed then.
import { minuteOf } from './marketPeriods.js';

export const SHOOTOUT_STATUSES = new Set(['PEN', 'PENALTIES', 'PENALTY_SHOOTOUT']);
// The clock sits on the same value (>= 90') this long (13 min, longer than any stoppage time): the 90 minutes are over and nothing is moving any more.
export const FROZEN_AT_FULL_TIME_MS = Math.max(0, Number(process.env.SETTLE_FROZEN_FULLTIME_MIN ?? 13)) * 60000;

// The provider's own final whistle of the 90 minutes: VC 1017 "Ndeshja mbaroi" with the clock at 5400 s or more (Bologna - Palermo 15.12:
// 1017 came at 22:51:43, the penalties followed for 12 minutes with the clock still at 5400 and the same 1-1). Kept in memory per match;
// after a restart the frozen-clock rule below takes over.
const fullTimeSeen = new Set();
export function noteFullTime(id, clockSeconds) {
  if (!id || !(Number(clockSeconds) >= 5400)) return;
  if (fullTimeSeen.size > 2000) fullTimeSeen.clear();
  fullTimeSeen.add(id);
}
export const fullTimeWasSeen = (id) => fullTimeSeen.has(id);
export const forgetFullTime = (id) => { fullTimeSeen.delete(id); };

// Remember since when the clock of a match shows the same WHOLE minute (the display keeps counting seconds, 90:30, 90:34 ...,
// but past full time the minute never moves on). Returns that moment (ms).
export function trackClock(seen, id, liveMinute, now = Date.now()) {
  const text = String(minuteOf(liveMinute) ?? '');
  const prev = seen.get(id);
  if (!prev || prev.text !== text) { seen.set(id, { text, since: now }); return now; }
  return prev.since;
}

const hasIntScore = (row) => row.live_home_score != null && row.live_away_score != null
  && Number.isInteger(Number(row.live_home_score)) && Number.isInteger(Number(row.live_away_score));

// Is the regular time of a match that is still listed live over, with a score we can settle the 90-minute tickets on?
export function isRegularTimeFinished(row, { frozenSince, now = Date.now(), fullTime = false } = {}) {
  if (!row || !hasIntScore(row)) return false;
  if (fullTime) return true;
  if (SHOOTOUT_STATUSES.has(String(row.live_status || '').toUpperCase().trim())) return true;
  if (FROZEN_AT_FULL_TIME_MS <= 0) return false;
  const minute = minuteOf(row.live_minute);
  if (minute == null || minute < 90) return false;
  return Number.isFinite(frozenSince) && now - frozenSince >= FROZEN_AT_FULL_TIME_MS;
}
