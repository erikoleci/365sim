// Shared rules for deciding that two provider records are the SAME fixture (pre-match catalogue vs in-play).
// Kept free of imports from settlement/liveTwin so both can use it.

const GENERIC_CLUB_WORDS = new Set(['fc', 'cf', 'ca', 'rc', 'sc', 'ac', 'as', 'cd', 'sd', 'ud', 'afc', 'sk', 'fk', 'stade', 'de', 'la', 'le', 'el', 'a', 'da', 'do', 'of', 'club', 'calcio', 'ad', 'deportivo', 'deportes']);
function clubKeyWords(name) {
  return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((t) => t.length > 1 && !GENERIC_CLUB_WORDS.has(t));
}
export function looseSameClub(a, b) {
  const ka = clubKeyWords(a), kb = clubKeyWords(b);
  if (!ka.length || !kb.length) return false;
  const [s, l] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  return s.every((t) => l.some((u) => u === t || (t.length >= 4 && u.length >= 4 && (u.startsWith(t) || t.startsWith(u)))));
}

// Strongest link between the two records of one fixture: SAME league key, kick-off within 2 minutes, and at least one
// club that matches. The provider writes the other club differently ("Reserves" / "II"), but league + minute never
// differ for the same fixture, so this does not depend on how the names are spelled.
export const LINK_START_TOLERANCE_MS = 2 * 60000;
// "england-amateur" (the provider's key for the lower / development leagues) is the same country as "england".
export const leagueCountry = (key) => { const m = /^l365_([a-z0-9-]+)__/.exec(String(key || '')); return m ? m[1].replace(/-amateur$/, '') : null; };
// A youth / reserve / women's marker in a club name ("Barnsley U21", "Sheffield Wednesday Reserve", "Arsenal W"). Across two
// DIFFERENT leagues a record that carries such a marker is never linked to one that carries none: the senior side and its U21
// are different teams, even at the same minute, and a ticket must not move onto the wrong one.
const QUALIFIER = /\b(u\s?\d{2}|women|womens|ladies|w|ii|iii|b|c|reserves?|youth|juniors?|jr)\b/;
export const hasQualifier = (x) => [x.home_team, x.away_team].some((n) => QUALIFIER.test(String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ')));
// Same as looseSameClub but a 3-letter abbreviation counts too ("Sheff Wed" / "Sheffield Wednesday"). Only used where the
// league country, the kick-off minute AND both clubs are required, so the shorter prefix cannot link two different fixtures.
function looseSameClubShort(a, b) {
  const ka = clubKeyWords(a), kb = clubKeyWords(b);
  if (!ka.length || !kb.length) return false;
  const [s, l] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  return s.every((t) => l.some((u) => u === t || (t.length >= 3 && u.length >= 3 && (u.startsWith(t) || t.startsWith(u)))));
}
export function strictSameFixture(a, b) {
  if (!a || !b || !a.league || !b.league) return false;
  const ta = Date.parse(a.start_time), tb = Date.parse(b.start_time);
  if (!Number.isFinite(ta) || !Number.isFinite(tb) || Math.abs(ta - tb) > LINK_START_TOLERANCE_MS) return false;
  const oneClub = looseSameClub(a.home_team, b.home_team) || looseSameClub(a.away_team, b.away_team)
    || looseSameClub(a.home_team, b.away_team) || looseSameClub(a.away_team, b.home_team);
  if (a.league === b.league) return oneClub;
  // The provider names the same league differently on its two records ("laliga" / "spain_la_liga"): same COUNTRY and
  // BOTH clubs matching is then required, so "Sporting CP" in another league of that country cannot be mistaken for it.
  const ca = leagueCountry(a.league);
  if (!ca || ca !== leagueCountry(b.league)) return false;
  if (hasQualifier(a) !== hasQualifier(b)) return false;
  return (looseSameClubShort(a.home_team, b.home_team) && looseSameClubShort(a.away_team, b.away_team))
    || (looseSameClubShort(a.home_team, b.away_team) && looseSameClubShort(a.away_team, b.home_team));
}
