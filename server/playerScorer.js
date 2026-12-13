// "Shenon Gol Lojtari" (the player scores at any time). Offered ONLY before kick-off and ONLY for the leagues listed in
// PLAYER_SCORER_LEAGUES (exact league keys, comma separated; empty = never offered). Settled from the scorer names the provider's own
// goal list gives; a bet that cannot be decided from them with certainty stays PENDING for the admin -- it is never settled on a guess.

const norm = (s) => String(s ?? '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ß/g, 'ss').replace(/ł/g, 'l').replace(/đ/g, 'd').replace(/ı/g, 'i')
  .replace(/\s+/g, ' ').trim();

export const SCORER_MARKET_NAME = 'shenon gol lojtari';
// The provider's scorer markets that are settled from the goal log: "Shenon Gol Lojtari" and its twin "Shenon gol gjate ndeshjes
// Lojtari" (scores at least once), "Shenon 2 / 3 ose me shume gola lojtari" (scores at least that many). -> { need } or null.
const MULTI_SCORER_RE = /^shenon (2|3) ose me shume gola lojtari$/;
export function scorerMarketSpec(name) {
  const n = norm(name);
  if (n === SCORER_MARKET_NAME || n === 'shenon gol gjate ndeshjes lojtari') return { need: 1 };
  const m = n.match(MULTI_SCORER_RE);
  return m ? { need: Number(m[1]) } : null;
}
export const isScorerMarketName = (name) => scorerMarketSpec(name) !== null;

const leagueSet = () => new Set(String(process.env.PLAYER_SCORER_LEAGUES || '').split(',').map((s) => s.trim()).filter(Boolean));
// Pre-match only: once the match has started the market is closed (a goal already in would decide it).
export function playerScorerOffered(row, now = Date.now()) {
  if (!row || !row.league) return false;
  if (!leagueSet().has(String(row.league))) return false;
  const kickoff = Date.parse(row.start_time);
  return Number.isFinite(kickoff) && kickoff > now;
}

// "Diks, Kevin" and "Kevin Diks" are the same player: compare the SET of words (order and punctuation ignored).
export function nameTokens(s) {
  return norm(s).replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean).sort();
}
export function sameNameTokens(a, b) {
  const x = nameTokens(a), y = nameTokens(b);
  return x.length >= 2 && x.length === y.length && x.every((t, i) => t === y[i]);
}
// Own goals are marked "Name (a.g.)" by the Flashscore / API-Football fill (flashscoreMap.js, apiFootball.js); "own goal" / "autogol" / "og" are accepted too.
const OWN_GOAL_RE = /\(\s*a\.?\s*g\.?\s*\)|\b(own goal|autogol|og)\b/i;
const withoutOwnGoalTag = (s) => String(s || '').replace(/\(\s*a\.?\s*g\.?\s*\)|\(?\b(own goal|autogol|og)\b\)?/gi, ' ');

// goals: [{ team, player, detail }] of the match, in any order. Returns 'WON' | 'LOST' | null (null = leave PENDING for the admin).
//  WON  : a goal carries this player's name (a goal marked as an own goal never counts: the bet is left to the admin).
//  LOST : the final score is known, EVERY goal of the match is logged with a name, and none of them is this player's
//         (0-0: no goal, no scorer: LOST).
export function decideScorerLeg(selectionName, goals, homeScore, awayScore, { autoWin = false, need = 1 } = {}) {
  const total = Number(homeScore) + Number(awayScore);
  if (!Number.isFinite(total)) return null;
  const list = Array.isArray(goals) ? goals : [];
  const hit = list.filter((g) => g && g.player && sameNameTokens(selectionName, withoutOwnGoalTag(g.player)));
  // A goal with this player's name is NOT proof that he scored: the provider logs an own goal as a normal goal of the other team under the
  // own-goal scorer's name (Everton - Liverpool 29.11: Frimpong, a Liverpool player, appears as an Everton goal). Without a squad list
  // a win can be wrong for an own-goal scorer. The settlement turns the automatic win ON by default (owner's decision 29.11);
  // PLAYER_SCORER_AUTO_WIN=0 leaves every win to the admin. A goal marked (a.g.) / own goal is always left to the admin.
  if (hit.length >= need) return autoWin && !hit.some((g) => OWN_GOAL_RE.test(String(g.player) + ' ' + String(g.detail || ''))) ? 'WON' : null;
  if (total === 0) return list.length === 0 ? 'LOST' : null;
  if (list.length !== total) return null; // a goal is missing from the log: cannot say nobody else scored
  if (list.some((g) => !g || !String(g.player || '').trim())) return null; // a goal without a name might be this player's
  return 'LOST';
}
