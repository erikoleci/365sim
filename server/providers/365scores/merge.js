// Pure merge rules for a stored 365Scores match row and a freshly normalised one (no I/O, unit tested).
//  1. A missing (null) value in the new answer never overwrites a stored value.
//  2. UNKNOWN status never replaces a known one.
//  3. A terminal status (finished / cancelled / abandoned) is not walked back to scheduled / live / delayed by a later,
//     partial answer; the disagreement is reported (`conflict`) instead, for the admin to look at.
//  4. Nothing is written when nothing changed (the caller skips the UPDATE).
import { TERMINAL_KINDS } from './normalize.js';

export const MATCH_FIELDS = [
  ['sportId', 'sport_id'], ['competitionId', 'competition_id'], ['competitionName', 'competition_name'], ['countryName', 'country_name'],
  ['homeTeamId', 'home_team_id'], ['homeTeam', 'home_team'], ['awayTeamId', 'away_team_id'], ['awayTeam', 'away_team'],
  ['startTime', 'start_time'], ['statusKind', 'status_kind'], ['statusSource', 'status_source'], ['statusText', 'status_text'],
  ['statusGroup', 'status_group'], ['minute', 'minute'], ['homeScore', 'home_score'], ['awayScore', 'away_score'],
  ['homePenalties', 'home_penalties'], ['awayPenalties', 'away_penalties'],
];

const STATUS_COLS = new Set(['status_kind', 'status_source', 'status_text', 'status_group', 'minute', 'home_score', 'away_score', 'home_penalties', 'away_penalties']);

const same = (a, b) => {
  if (a == null && b == null) return true;
  if (a instanceof Date) a = a.toISOString();
  if (b instanceof Date) b = b.toISOString();
  if (typeof a === 'number' || typeof b === 'number') return Number(a) === Number(b);
  if (/^\d{4}-\d{2}-\d{2}T/.test(String(a)) && /^\d{4}-\d{2}-\d{2}T/.test(String(b))) return Date.parse(a) === Date.parse(b);
  return String(a) === String(b);
};

export function mergeMatch(existing, incoming) {
  const row = existing ? { ...existing } : {};
  const changed = [];
  let conflict = null;
  const exKind = existing && existing.status_kind;
  const newKind = incoming.statusKind;
  let blockStatus = false;
  if (newKind === 'UNKNOWN' && exKind && exKind !== 'UNKNOWN') blockStatus = true;
  if (exKind && TERMINAL_KINDS.has(exKind) && newKind && !TERMINAL_KINDS.has(newKind) && newKind !== 'POSTPONED') {
    blockStatus = true;
    if (newKind !== 'UNKNOWN') conflict = `stored ${exKind}, provider now says ${newKind}`;
  }
  for (const [src, col] of MATCH_FIELDS) {
    const v = incoming[src];
    if (v === undefined || v === null) continue; // rule 1
    if (blockStatus && STATUS_COLS.has(col)) continue; // rules 2 + 3
    if (!existing || !same(existing[col], v)) {
      row[col] = v;
      changed.push(col);
    }
  }
  return { row, changed, conflict };
}
