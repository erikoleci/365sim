// Pure, DB-free rules for WHEN a market may still take bets, based on the match
// period. Shared by the bet placement route (server-side guard), the match
// mapper (so the UI shows closed markets as locked) and the settlement code.
//
// Only what the provider data lets us decide is decided here: a clearly named
// first-half market is closed once the first half is over. Everything else
// (full-time, second-half, combos, HT/FT doubles) is left to the provider's own
// suspension (price <= 1.01) so we never close a market on a guess.

// Lowercase + strip diacritics + collapse whitespace ("Pjesa e Parë" -> "pjesa e pare").
// Market names repeat thousands of times per list rebuild (same few hundred labels on every match), so the result is
// memoised in a bounded Map (cleared when it grows past the cap) instead of running NFD + 3 regexes each time.
const NORM_CAP = 20000;
const normCache = new Map();
import { hasFullTime, isShootoutMarket } from './shootout.js';

export function normMarketText(str) {
  const key = typeof str === 'string' ? str : String(str ?? '');
  const hit = normCache.get(key);
  if (hit !== undefined) return hit;
  const out = key
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  if (normCache.size >= NORM_CAP) normCache.clear();
  normCache.set(key, out);
  return out;
}

// The provider names periods in several forms, all seen on real tickets:
//   "Rezultati Pjesa e Parë", "Rezultati Pjesës së Parë" (genitive: pjesës + së),
//   "Rezultati Pjesa I" / "Pjesa II" (Roman numerals), "1. pjesa", "1st Half",
//   and the short forms of the provider's own labels: "Total Gola P1" / "P2", "Pj1", "1H"
//   (but "P1+P2" / "P1/P2" = both halves together, which is no single period).
// (input must be normalised: lowercase, no diacritics -> "pjeses se pare")
// The ordinal may carry its Albanian ending: "Pjesën e 1re" / "Pjesën e 2të" (normalised "1re" / "2te").
export const FIRST_HALF_RE = /(?:\bne\s+)?(?:\bpjes(?:a|en|es|e)\s+(?:s?e\s+)?(?:pare|1(?:re)?|i)\b|\b1\.?\s*pjes(?:a|en|es|e)\b|\b(?:1st|first)\s+half\b|\bne\s+pushim\b|\b(?:p|pj)\.?\s*1\b(?!\s*[+/&-]\s*(?:p|pj)\.?\s*2\b)|\b(?:1h|h1)\b(?!\s*[+/&-]\s*(?:2h|h2)\b))/;
export const SECOND_HALF_RE = /(?:\bne\s+)?(?:\bpjes(?:a|en|es|e)\s+(?:s?e\s+)?(?:dyte|2(?:te)?|ii)\b|\b2\.?\s*pjes(?:a|en|es|e)\b|\b(?:2nd|second)\s+half\b|(?<!(?:p|pj)\.?\s*1\s*[+/&-]\s*)\b(?:p|pj)\.?\s*2\b|(?<!(?:1h|h1)\s*[+/&-]\s*)\b(?:2h|h2)\b)/;

// Names that only make sense WITH a period phrase around them ("Rezultati Pjesa I").
export const PERIOD_BASE_ALIASES = {
  rezultati: 'rezultati final',
  'rezultati i': 'rezultati final', // "Rezultati i Pjesës së Parë"
  fituesi: 'rezultati final',
  golat: 'numri i golave',
  'mbi/nen': 'numri i golave',
  'lart/poshte': 'numri i golave',
};

// Cut the period phrase out of a NORMALISED market name: { period, base }.
export function splitPeriod(name) {
  for (const [re, period] of [[FIRST_HALF_RE, 'H1'], [SECOND_HALF_RE, 'H2']]) {
    if (re.test(name)) {
      const base = name.replace(re, ' ').replace(/[-:()]/g, ' ').replace(/\s+/g, ' ').trim();
      return { period, base };
    }
  }
  return { period: null, base: name };
}

// 'H1' | 'H2' | null. A name that mentions both halves ("1st half / 2nd half")
// is ambiguous and returns null rather than being closed by guess.
export function marketPeriod(marketName) {
  const n = normMarketText(marketName);
  if (!n) return null;
  const first = FIRST_HALF_RE.test(n);
  const second = SECOND_HALF_RE.test(n);
  if (first && !second) return 'H1';
  if (second && !first) return 'H2';
  return null;
}

export const EXTRA_TIME_CLOCK_MINUTE = 106;
export const EXTRA_TIME_STATUSES = new Set(['ET', 'EXTRA_TIME', 'PEN', 'PENALTIES', 'AET']);

// Provider live status codes that can only occur AFTER the first half
// (see utils/liveStatus.ts and server/oddsUtils.js estimateLiveMinute).
const PAST_FIRST_HALF_STATUSES = new Set([
  'HT', 'HALFTIME', 'HALF_TIME', 'PAUSED',
  '2H', 'SECOND_HALF',
  'ET', 'EXTRA_TIME', 'PEN', 'PENALTIES',
  'FT', 'AET', 'ENDED', 'FINISHED',
]);

// A sane match clock is at most ~130 minutes. A bare integer above that is the
// provider's seconds counter ("1776" = 29:36), not minutes (same rule as the
// client's parseLiveClock). Returns the whole minute, or null if unusable.
const MAX_SANE_MINUTE = 130;
export function minuteOf(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    const minutes = n > MAX_SANE_MINUTE ? Math.floor(n / 60) : n;
    return minutes > MAX_SANE_MINUTE ? null : minutes;
  }
  const m = s.match(/^(\d+)(?::\d{1,2})?\+?/);
  if (!m) return null;
  const minutes = Number(m[1]);
  return minutes > MAX_SANE_MINUTE ? null : minutes;
}

// Wall-clock limits (minutes since kickoff). The first half, even with long
// stoppage time, is over well before 60 minutes of real time have passed. With
// no live data at all, 50 minutes after kickoff is already past it.
// First-half stoppage time is unbounded (+6, +15, +20 happen), so the GAME clock never ends the
// first half: only the break itself does (the provider's half-time signal). The wall clock stays
// as a backstop for a missed signal: even a first half with +20 ends ~70 real minutes after kickoff.
export const FIRST_HALF_MAX_WALL_MIN = 80;
// A break (half time, ~15 min) has passed when the real time since kick-off exceeds the game clock by this much: in the first half the
// two differ only by the kick-off delay (0-5 min, even in +18 stoppage time), in the second half by the break (15). Needs a game minute of
// 46+ so a delayed kick-off early in the first half is never mistaken for it. Used when the provider never signalled half time.
export const BREAK_GAP_MIN = 12;
export const BREAK_MIN_CLOCK = 46;
const FIRST_HALF_NO_DATA_WALL_MIN = 50;

// Has the first half of this match (a matches_cache row) already ended?
// Decided by the half-time signal (status HT / 2H..., or the captured half-time score), never by
// the game clock -- "46:10" is still the first half when the referee added 6 minutes.
export function isPastFirstHalf(row, now = Date.now()) {
  if (!row) return false;
  const kickoff = Date.parse(row.start_time);
  if (!Number.isFinite(kickoff) || kickoff > now) return false; // not started yet
  if (row.status === 'FINISHED') return true;
  const raw = String(row.live_status ?? '').toUpperCase().trim();
  if (PAST_FIRST_HALF_STATUSES.has(raw)) return true;
  // The REST sync can overwrite the status with a numeric code nobody can read; the half-time
  // score captured at the whistle (from the websocket's HT signal) still tells the break happened.
  if (row.ht_home != null) return true;
  const minute = minuteOf(row.live_minute);
  const elapsedMin = (now - kickoff) / 60000;
  if (elapsedMin >= FIRST_HALF_MAX_WALL_MIN) return true;
  if (minute != null && minute >= BREAK_MIN_CLOCK && elapsedMin - minute >= BREAK_GAP_MIN) return true; // the break has happened (see BREAK_GAP_MIN)
  if (!raw && minute == null && elapsedMin >= FIRST_HALF_NO_DATA_WALL_MIN) return true;
  return false;
}

// Why a market of this match no longer accepts bets, or null if it still does.
//   MATCH_FINISHED   the match is over -> every market is closed
//   FIRST_HALF_OVER  a first-half market after the first half
export function getMarketClosedReason(row, marketName, now = Date.now()) {
  if (!row) return null;
  if (row.status === 'FINISHED') return 'MATCH_FINISHED';
  // Final whistle of the 90 minutes seen (the tie goes to penalties): every market but the shootout ones is over.
  if (row.id && hasFullTime(row.id) && !isShootoutMarket(marketName)) return 'REGULAR_TIME_OVER';
  if (row.id && hasFullTime(row.id) && isShootoutMarket(marketName)) return null;
  // Extra time / penalties: the regular-time result is fixed, and no market of ours is settled on 120 minutes.
  if (EXTRA_TIME_STATUSES.has(String(row.live_status || '').toUpperCase().trim())) return 'REGULAR_TIME_OVER';
  // The provider's real extra-time status codes are not known (only 1, 2, 3 were ever seen), so a clock that is far past any stoppage time
  // closes the regular-time markets by itself: nothing but extra time runs beyond ~105'. Shootout markets stay as they are.
  if (row.status === 'LIVE' && !isShootoutMarket(marketName)) {
    const clock = minuteOf(row.live_minute);
    if (clock != null && clock >= EXTRA_TIME_CLOCK_MINUTE) return 'REGULAR_TIME_OVER';
  }
  if (marketPeriod(marketName) === 'H1' && isPastFirstHalf(row, now)) return 'FIRST_HALF_OVER';
  return null;
}
