// Club-name comparison for the backup odds providers (1-3plus, 1xBet). First the project's strict sameTeam(); if that says
// no, once more with the club-type words dropped from both names ("UE Sant Andreu" = "Sant Andreu", "SD Eibar" = "Eibar").
// Never on its own: the callers also require the other club, the kick-off (±15 min) and a single candidate.
// Qualifiers (U19, women, B, II) are NOT dropped, so a youth / women / reserve side never becomes the senior club.
import { sameTeam } from '../fixtureDedupe.js';

const CLUB_WORDS = new Set(['ue', 'cd', 'cf', 'rc', 'sd', 'ud', 'ad', 'ce', 'ca', 'cp', 'sc', 'fc', 'ac', 'as', 'afc', 'fk', 'sk', 'nk', 'bk', 'if', 'sv', 'vfb', 'vfl', 'tsv', 'club', 'calcio', 'sad']);
const strip = (name) => {
  const words = String(name || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  const kept = words.filter((w) => !CLUB_WORDS.has(w));
  return kept.length ? kept.join(' ') : words.join(' ');
};

export function providerSameTeam(a, b) {
  if (sameTeam(a, b)) return true;
  const sa = strip(a), sb = strip(b);
  return sa.length >= 3 && sb.length >= 3 && (sa === sb || sameTeam(sa, sb));
}
