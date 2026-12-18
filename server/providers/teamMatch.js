// Club-name comparison for the backup odds providers (1-3plus, 1xBet). First the project's strict sameTeam(); if that says
// no, once more with the club-type words dropped from both names ("UE Sant Andreu" = "Sant Andreu", "SD Eibar" = "Eibar").
// Never on its own: the callers also require the other club, the kick-off (±15 min) and a single candidate.
// Qualifiers (U19, women, B, II) are NOT dropped, so a youth / women / reserve side never becomes the senior club.
import { sameTeam } from '../fixtureDedupe.js';
import { COUNTRY_NAME_TO_TOKEN, slugDash, leagueCountryToken } from '../london365/leagueKeys.js';

const CLUB_WORDS = new Set(['ue', 'cd', 'cf', 'rc', 'sd', 'ud', 'ad', 'ce', 'ca', 'cp', 'sc', 'fc', 'ac', 'as', 'afc', 'fk', 'sk', 'nk', 'bk', 'if', 'sv', 'vfb', 'vfl', 'tsv', 'club', 'calcio', 'sad']);
const strip = (name) => {
  const words = String(name || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  const kept = words.filter((w) => !CLUB_WORDS.has(w));
  return kept.length ? kept.join(' ') : words.join(' ');
};

// A side that is not the first team: never joined to the first team by the "contained name" rule below.
const QUALIFIERS = new Set(['u17', 'u18', 'u19', 'u20', 'u21', 'u23', 'women', 'woman', 'femenino', 'feminine', 'w', 'b', 'c', 'ii', 'iii', 'reserves', 'reserve', 'res', 'youth', 'juniors', 'castilla', 'amateur', 'amateurs']);
const FILLER = new Set(['la', 'le', 'les', 'de', 'del', 'des', 'du', 'di', 'da', 'do', 'st', 'ste', 'san', 'santa', 'saint', 'sint', 'the', 'and', 'y', 'e', 'el', 'al', 'los', 'las']);
const words = (name) => strip(name).split(' ').filter(Boolean);
const rawWords = (name) => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);

// "Milizac" vs "La St Pierre de Milizac" (LondonPro365 writes the full club name, 1-3plus the town, 18.12.2026): every word
// of the shorter name is in the longer one, at least one of them 5+ letters and not a filler word, and neither name is a
// youth / women / reserve side. The callers still require the other club, the kick-off and one single candidate.
function containedName(a, b) {
  const wa = rawWords(a), wb = rawWords(b);
  const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  if (!short.length || short.length === long.length) return false;
  if ([...wa, ...wb].some((w) => QUALIFIERS.has(w))) return false;
  if (!short.some((w) => w.length >= 5 && !FILLER.has(w))) return false;
  // the last word (usually the town: "... de Milizac") must be the same: "St Pierre" is not "La St Pierre de Milizac"
  if (short[short.length - 1] !== long[long.length - 1]) return false;
  const longSet = new Set(long);
  return short.every((w) => longSet.has(w));
}

export function providerSameTeam(a, b) {
  // a women / youth / reserve side is never the same club as one without that mark (Lyon != Lyon W, Real Madrid != Castilla)
  const qa = qualifierKey(a);
  if (qa !== qualifierKey(b)) return false;
  if (sameTeam(a, b)) return true;
  // the same kind of side spelled differently ("Barcelona W" / "Barcelona Women"): compare the club part only
  if (qa) { const ba = baseName(a), bb = baseName(b); if (ba && bb && ba !== a && (ba === bb || sameTeam(ba, bb) || containedName(ba, bb))) return true; }
  // with the club words dropped ("UE Sant Andreu" = "Sant Andreu"): only an EXACT match. A loose comparison here made
  // "AC Milan" (-> "milan") the same as "Inter Milan" and "Sporting CP" (-> "sporting") the same as "Sporting Gijon".
  const sa = strip(a), sb = strip(b);
  if (sa.length >= 3 && sa === sb) return true;
  return containedName(a, b);
}

// Which kind of side a name is: '' first team, else its marks sorted ('u19', 'w', 'b' ...). Women spelled W / Women / Femenino
// / Ladies / Feminine all count as 'w'.
const QUAL_CANON = { women: 'w', woman: 'w', w: 'w', femenino: 'w', femenina: 'w', feminine: 'w', ladies: 'w', fem: 'w', reserves: 'res', reserve: 'res', res: 'res', ii: 'b', b: 'b', iii: 'c', c: 'c', youth: 'y', juniors: 'y', junior: 'y', castilla: 'b', amateur: 'am', amateurs: 'am' };
function baseName(name) {
  return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/)
    .filter((w) => w && !QUAL_CANON[w] && !/^u ?(1[5-9]|2[0-3])$/.test(w)).join(' ');
}
function qualifierKey(name) {
  const ws = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  const marks = new Set();
  for (const w of ws) {
    if (/^u ?(1[5-9]|2[0-3])$/.test(w)) marks.add(w.replace(' ', ''));
    else if (QUAL_CANON[w]) marks.add(QUAL_CANON[w]);
  }
  return [...marks].sort().join(',');
}

// The other club, when it does not match: still the same if the names share a real word ("Stade Pierre" / "La St Pierre de
// Milizac") or one is the initials of the other ("PSG" / "Paris Saint Germain"). Two different names (Italy / Turkey) never.
function otherClubCompatible(a, b) {
  const wa = words(a).filter((w) => w.length >= 4 && !FILLER.has(w)), wb = new Set(words(b).filter((w) => w.length >= 4 && !FILLER.has(w)));
  if (wa.some((w) => wb.has(w))) return true;
  const initials = (n) => words(n).filter((w) => !FILLER.has(w) || w === 'saint' || w === 'st').map((w) => w[0]).join('');
  const ca = strip(a).replace(/ /g, ''), cb = strip(b).replace(/ /g, '');
  return (ca.length >= 2 && ca.length <= 4 && initials(b) === ca) || (cb.length >= 2 && cb.length <= 4 && initials(a) === cb);
}

// Youth / women / reserve sides: never linked by the one-club rule (PSG and PSG Women can play the same evening).
const SIDE_QUALIFIER = /\b(u ?1[5-9]|u ?2[0-3]|women|woman|w|femenin[ao]?|feminine|ladies|b|c|ii|iii|reserves?|res|youth|juniors?|castilla|amateurs?)\b/i;
export const hasSideQualifier = (name) => SIDE_QUALIFIER.test(String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 ]+/g, ' '));

// One club + kick-off (a club does not play two matches at once), for when the other club is spelled too differently to match:
// ONE club matches strictly (`strict`), on the same side, the kick-off is within `toleranceMin`, that club has only this one
// fixture within ±3 h in `list`, and no name is a youth / women / reserve side. `pick` reads { start, home, away } of an entry.
export function linkByOneClub(row, list, { strict = sameTeam, toleranceMin = 15, pick = (m) => m } = {}) {
  const t = Date.parse(row.start_time);
  if (!Number.isFinite(t) || [row.home_team, row.away_team].some(hasSideQualifier)) return null;
  const near = (m, min) => Math.abs(pick(m).start - t) <= min * 60000;
  const byClub = (side) => {
    const ours = side === 'home' ? row.home_team : row.away_team;
    const all = list.filter((m) => near(m, 180) && (strict(ours, pick(m).home) || strict(ours, pick(m).away)));
    if (all.length !== 1) return null;
    const m = all[0], e = pick(m);
    if (!near(m, toleranceMin) || hasSideQualifier(e.home) || hasSideQualifier(e.away)) return null;
    if (!strict(ours, side === 'home' ? e.home : e.away)) return null; // home stays home
    const ourOther = side === 'home' ? row.away_team : row.home_team, theirOther = side === 'home' ? e.away : e.home;
    return otherClubCompatible(ourOther, theirOther) ? m : null;
  };
  const h = byClub('home'), a = byClub('away');
  if (h && a) return h === a ? h : null;
  return h || a || null;
}

// ---------------- country of the competition ----------------
// LondonPro365 keeps it in the league key ("l365_france__coupe_de_france"), 1-3plus as l.c ("France"), Flashscore as
// competition.country.name ("FRANCE" / "France"). One token each; international competitions (Europe, World, Africa...)
// and unknown ones give null = no check.
const INTERNATIONAL = new Set(['uefa', 'fifa', 'europe', 'world', 'international', 'africa', 'asia', 'south-america', 'north-central-america', 'oceania', 'other', 'league']);
const COUNTRY_ALIAS = { holland: 'netherlands', 'united-states': 'usa', 'usa': 'usa', 'south-korea': 'korea', 'korea-republic': 'korea', 'bosnia-and-herzegovina': 'bosnia-herzegovina', 'bosnia': 'bosnia-herzegovina', 'czechia': 'czech-republic', 'turkiye': 'turkey', 'ivory-coast': 'cote-d-ivoire', 'saudi-arabia': 'saudi', 'hong-kong': 'hong-kong-china' };
export function countryToken(name) {
  const raw = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  if (!raw) return null;
  let t = COUNTRY_NAME_TO_TOKEN[raw] || slugDash(raw.replace(/\s*&\s*/g, ' and '));
  // "England Amateur", "Spain Women", "Italy Youth", "Germany U19": the country is the first part
  t = t.replace(/-(amateurs?|women|womens|w|youth|juniors?|reserves?|u\d{2}|cup|cups|amateur-leagues?)$/, '');
  t = COUNTRY_NAME_TO_TOKEN[t.replace(/-/g, ' ')] || t;
  t = COUNTRY_ALIAS[t] || t;
  return t && !INTERNATIONAL.has(t) ? t : null;
}
// Our row's country, from its league key (or the league name when it is not a key).
export function rowCountryToken(row) {
  const league = String((row && row.league) || '');
  const m = league.match(/^l365_([a-z0-9-]+)__/);
  const t = m ? m[1] : leagueCountryToken(league);
  return countryToken(String(t || '').replace(/-/g, ' '));
}
// true unless BOTH countries are known and differ ("England" Liverpool is never "Uruguay" Liverpool Montevideo).
export function sameCountry(row, otherCountryName) {
  const a = rowCountryToken(row), b = countryToken(otherCountryName);
  return !a || !b || a === b;
}
