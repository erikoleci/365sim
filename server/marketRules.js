// Pure, DB-free rules deciding whether a bet on a market may be accepted RIGHT NOW.
//
// The cheat this closes: someone watches the match on TV, sees that the first half
// ended X-X (or a goal / a corner / a card just happened) while our feed is still a
// few seconds behind, and bets on an outcome that is already decided. Before this,
// only 1X2 odds changes were checked. Now EVERY market goes through one function,
// getBetBlockReason(), at placement time -- and again after the live bet delay.
//
// Policy for a match that is in play:
//   * Markets whose outcome can be decided from the live score (totals, both teams to
//     score, correct score) are refused as soon as the live score already decides them.
//   * Markets that cannot be decided early (1X2, double chance, draw no bet, handicap,
//     odd/even) stay open -- the provider's own price moves handle those.
//   * Markets we have NO reliable live data for (player/scorer markets, corners, cards,
//     timing/next-goal markets, combinations, anything we cannot classify) are closed
//     in play: nothing proves what has already happened, so betting on them live would
//     be betting against information the player may already have. They stay available
//     before kick-off. No configuration can reopen them.
//
// Names are matched on the provider's own wording (Albanian), normalised.

import { isScorerMarketName, playerScorerOffered } from './playerScorer.js';
import { isPenaltyLocked } from './penaltyLock.js';
import { cardsCounted } from './cardCount.js';
export { cardsCounted };
import { isGoalPaused } from './goalPause.js';
import { matchExtraMarket, UNSETTLEABLE_NAME } from './extraMarkets.js';
import { parseProviderMarket, teamGoalsOption } from './providerMarkets.js';
import { isOfferedShootoutMarket, isShootoutMarket, shootoutBlockReason } from './shootout.js';
import { normMarketText as norm, splitPeriod, PERIOD_BASE_ALIASES, isPastFirstHalf, getMarketClosedReason } from './marketPeriods.js';

// Shared with the settlement code (matchSettlement.js): both sides must agree on
// what each market is, so these sets live in exactly one place.
// 'totali' / 'total' are the short names used inside combination markets ("Rezultat Final & Totali").
export const TOTAL_GOALS_PREFIXES = ['numri i golave ne ndeshje', 'numri i golave', 'totali i golave', 'total goals', 'total gola', 'totali gola', 'golat ne ndeshje', 'totali', 'total'];
export const H2H_NAMES = new Set(['rezultat final', 'rezultati final', '1x2', 'rezultati i ndeshjes', 'fituesi i ndeshjes']);
export const BTTS_NAMES = new Set(['gol/jogol', 'gol/jgol', 'gol / jgol', 'gol/jo gol', 'gol / jo gol', 'gol-jogol', 'gol / jogol', 'gol jo gol live', 'gol jogol live', 'te dy skuadrat shenojne', 'both teams to score', 'both teams score']);
export const DOUBLE_CHANCE_NAMES = new Set(['dopioshans live', 'dopioshans', 'dopio shans', 'double chance', 'double chance (match)', 'shans i dyfishte']);
export const CORRECT_SCORE_NAMES = new Set(['rezultati sakte live', 'rezultati i sakte', 'rezultati ekzakt', 'correct score']);
// "Skuadra që shënon e para" / "First team to score": decided from the logged goal order
// (matchSettlement.js). Only these explicit team-based names; "Goli i Parë" may be a player
// market, so it is NOT claimed here.
export const FIRST_TEAM_TO_SCORE_NAMES = new Set([
  'skuadra qe shenon e pare', 'skuadra qe shenon e para', 'skuadra e pare qe shenon', 'skuadra qe shenon i pari',
  'ekipi qe shenon e pare', 'ekipi qe shenon i pari', 'first team to score', 'team to score first',
  'cila skuader shenon golin e 1re', 'cila skuader shenon golin e pare',
  'shenon golin e pare (skuadra)', 'shenon golin e pare skuadra', 'shenon golin e pare',
]);
export const LAST_TEAM_TO_SCORE_NAMES = new Set([
  'shenon golin e fundit (skuadra)', 'shenon golin e fundit skuadra', 'shenon golin e fundit',
  'skuadra qe shenon e fundit', 'skuadra e fundit qe shenon', 'skuadra qe shenon i fundit', 'ekipi qe shenon i fundit',
  'ekipi qe shenon e fundit', 'last team to score', 'team to score last',
  'cila skuader shenon golin e fundit',
]);
// "Goli i Parë / i Fundit": settled ONLY when the selection is a side (1 / 2 / team / no goal);
// a player selection stays PENDING (the provider gives no scorer names). Not counted as
// auto-settling in the coverage report because the market name alone does not tell.
export const FIRST_GOAL_NAMES = new Set(['goli i pare', 'gola i pare', 'goli i pare ne ndeshje', 'first goal']);
export const LAST_GOAL_NAMES = new Set(['goli i fundit', 'gola i fundit', 'goli i fundit ne ndeshje', 'last goal']);
// "<Team> scores in both halves": settled only for a team selection (1 / 2 / team name).
export const BOTH_HALVES_NAMES = new Set([
  'shenon ne te dyja pjeset', 'shenojne ne te dyja pjeset', 'skuadra qe shenon ne te dyja pjeset',
  'shenon ne dy pjeset', 'ekipi qe shenon ne te dyja pjeset', 'team to score in both halves',
]);
// "Goli i parë në pjesën e parë" (options "None 1" / "1 1" / "2 1"): kept apart from GOAL_ORDER_NAMES because its
// options are not plain sides. Settled from the half-time score and who scored first.
// "Shenon golin e trete|peste (skuadra)" (the Nth goal of the match) and "Shenon Golin e 1|2 Pjesa1" (the Nth goal of the first half):
// options 1 / X / 2 = the team that scores that goal / no such goal. Settled from the logged goal order (goalOrder.sides).
const NTH_GOAL_WORDS = { trete: 3, katert: 4, peste: 5, gjashte: 6, shtate: 7, tete: 8, nente: 9, dhjete: 10 };
export function nthGoalSpec(nameNorm) {
  const m = String(nameNorm || '').match(/^shenon golin e (?:(trete|katert|peste|gjashte|shtate|tete|nente|dhjete)(?: \(?skuadra\)?)?|(\d+) pjesa ?1)$/);
  if (!m) return null;
  return m[1] ? { n: NTH_GOAL_WORDS[m[1]], half1: false } : { n: Number(m[2]), half1: true };
}
export const FIRST_GOAL_H1_NAMES = new Set(['goli i pare ne pjesen e pare', 'gola i pare ne pjesen e pare', 'goli i pare ne pjese te pare', 'first goal 1st half']);
// Markets decided by the ORDER of match events (the feed gives corner / card / goal events with their
// side, recorded as the counters move): first / last corner, first card, second goal. Side options
// (1 / 2) only; the "X" option has no confirmed meaning, so it is never decided.
export const CORNER_ORDINALS = { pare: 1, dyte: 2, trete: 3, katert: 4, peste: 5, gjashte: 6, shtate: 7, tete: 8, nente: 9, dhjete: 10 };
export const EVENT_ORDER_RE = /^(godet kornen e (pare|dyte|trete|katert|peste|gjashte|shtate|tete|nente|dhjete|fundit)|merr kartonin e pare|shenon golin e dyte)\b/;
// "X" has no meaning in first / last corner, first card and second goal (nobody does it): the option
// is not offered, since it could never be settled (the settlement rule leaves it PENDING).
const isNoSideOption = (o) => /^(x|draw|barazim)$/.test(norm(o && (o.name ?? o.id))) || /^(x|draw)$/.test(norm(o && o.id));
export const isUnofferedEventOrderOption = (marketName, o) => EVENT_ORDER_RE.test(norm(marketName)) && isNoSideOption(o);
export const GOAL_ORDER_NAMES = new Set([...FIRST_TEAM_TO_SCORE_NAMES, ...LAST_TEAM_TO_SCORE_NAMES, ...FIRST_GOAL_NAMES, ...LAST_GOAL_NAMES]);
export const HANDICAP_NAMES = new Set(['handikap', 'hendikep', 'handicap', 'handikap ne ndeshje', 'hendikep ne ndeshje']);
// "Handikap Aziatik" (+ "Pjesa 1-rë" / "Pjesa 2-të": splitPeriod leaves the ordinal suffix "re" / "te" behind).
// Like the plain handicap it cannot be decided before the end by the score alone, so it is open in play;
// it is settled from the final / half score by extraMarkets.js + asianLines.js (quarter lines included).
export const ASIAN_HANDICAP_RE = /^handikap aziatik(?: (?:re|te))?$/;

// Parses "Lart 1.5" / "Mbi 2,5" / "Over-2.5" / "Poshtë 3.5" / "Under 0.5".
export function parseOverUnder(text) {
  const m = norm(text).match(/^(lart|mbi|over|poshte|nen|under)[\s-]*([0-9]+(?:[.,][0-9]+)?)$/);
  if (!m) return null;
  const side = m[1] === 'lart' || m[1] === 'mbi' || m[1] === 'over' ? 'Over' : 'Under';
  const point = parseFloat(m[2].replace(',', '.'));
  return Number.isNaN(point) ? null : { side, point };
}

// -> { kind, period, side? }
//   kind: result | double_chance | dnb | handicap | odd_even | totals | team_totals | btts
//         | correct_score | htft | corners | cards | combo | other
//   period: 'H1' | 'H2' | null      side: 'home' | 'away' (team totals only)
export function classifyMarket(marketId, marketName, { home, away } = {}) {
  const id = String(marketId ?? '');
  const full = norm(marketName);
  const { period, base: rawBase } = splitPeriod(full);
  const base = PERIOD_BASE_ALIASES[rawBase] || rawBase;

  // canonical keys (The Odds API / our own mapping) carry their meaning in the id
  if (id.endsWith('-h2h')) return { kind: 'result', period };
  if (id.endsWith('-totals')) return { kind: 'totals', period };
  if (id.endsWith('-btts')) return { kind: 'btts', period };
  if (id.endsWith('-double_chance')) return { kind: 'double_chance', period };
  if (id.endsWith('-draw_no_bet')) return { kind: 'dnb', period };
  if (id.endsWith('-spreads')) return { kind: 'handicap', period };
  if (!full) return { kind: 'other', period };

  if (/korn|corner/.test(full)) return { kind: 'corners', period };
  if (/karton|\bcards?\b|booking/.test(full)) return { kind: 'cards', period };
  if (/&/.test(full)) return { kind: 'combo', period }; // "45/90 & Numri i Golave", "Pushim/Fund & Totali": never a plain htft
  if (/\bht\b|\bft\b|pushim\s*\/\s*fund|\b45\s*\/\s*90\b|^pjesa (e )?pare ?\/ ?pjesa (e )?dyte$/.test(full)) return { kind: 'htft', period };
  if (/\bdhe\b|\+/.test(full)) return { kind: 'combo', period };

  if (H2H_NAMES.has(base)) return { kind: 'result', period };
  if (BTTS_NAMES.has(base)) return { kind: 'btts', period };
  if (DOUBLE_CHANCE_NAMES.has(base)) return { kind: 'double_chance', period };
  if (/\b(no bet|draw no bet)\b|barazimi = rimbursim|^fitore ?\/ ?fitore$/.test(full)) return { kind: 'dnb', period };
  if (TOTAL_GOALS_PREFIXES.includes(base)) return { kind: 'totals', period };
  for (const prefix of TOTAL_GOALS_PREFIXES) {
    if (home && base === `${prefix} ${norm(home)}`) return { kind: 'team_totals', period, side: 'home' };
    if (away && base === `${prefix} ${norm(away)}`) return { kind: 'team_totals', period, side: 'away' };
    if (['shtepiaku', 'vendasi', 'shtepise', 'pritesi', 'pritesit', 'home', 'host'].some((w) => base === `${prefix} ${w}`)) return { kind: 'team_totals', period, side: 'home' };
    if (['udhetuesi', 'udhetuesit', 'mysafiri', 'mysafir', 'vizitori', 'vizitor', 'away', 'guest'].some((w) => base === `${prefix} ${w}`)) return { kind: 'team_totals', period, side: 'away' };
  }
  if (/\b(tek|odd)\b/.test(full) && /\b(cift|even)\b/.test(full)) return { kind: 'odd_even', period };
  if ((FIRST_TEAM_TO_SCORE_NAMES.has(base) || LAST_TEAM_TO_SCORE_NAMES.has(base)) && !period) return { kind: 'first_scorer', period };
  if (CORRECT_SCORE_NAMES.has(base)) return { kind: 'correct_score', period };
  if (HANDICAP_NAMES.has(base) || ASIAN_HANDICAP_RE.test(base)) return { kind: 'handicap', period };
  return { kind: 'other', period };
}

function liveScore(row) {
  const h = row.live_home_score;
  const a = row.live_away_score;
  if (h == null || a == null) return null;
  const H = Number(h);
  const A = Number(a);
  return Number.isFinite(H) && Number.isFinite(A) ? { h: H, a: A } : null;
}

// Goals scored in the market's own period, or null when we cannot know them.
// First-half markets are closed after the first half elsewhere, so while they are
// open the current score IS the first-half score. Second half = score minus the
// half-time score captured at the whistle (null if we never captured it).
function periodScore(row, period, now) {
  const s = liveScore(row);
  if (!s) return null;
  if (period !== 'H2') return s;
  if (!isPastFirstHalf(row, now)) return { h: 0, a: 0 };
  if (row.ht_home == null || row.ht_away == null) return null;
  const h = s.h - Number(row.ht_home);
  const a = s.a - Number(row.ht_away);
  return h >= 0 && a >= 0 ? { h, a } : null;
}

// What the system does with a market, by name: can it be settled automatically, and can it
// be bet on while the match is in play. Shared by the admin coverage report and the guards.
// Kinds matchSettlement.js settles from the result (some need extra data: half-time score for
// htft and the 1st/2nd-half variants, corner/card counters for corners and cards).
// Corner / card markets the counters cannot decide: booking points,
// handicaps, first/second half, "which half", ... Used by matchSettlement (to leave the leg
// PENDING) and by describeMarket (so the coverage report says the same thing).
export const STATS_UNDECIDABLE = /pike|points|\bbookings?\b|\bhandikap|\bhandicap|\bpare\b|\bdyte\b|\bfillim|\bfirst\b|\bpushim|\bnjeri\b/;
const stripP1P2 = (name) => String(name).replace(/p1\s*\+\s*p2/g, '');

const AUTO_SETTLES = new Set([
  'result', 'double_chance', 'dnb', 'handicap', 'odd_even', 'totals', 'team_totals', 'btts',
  'correct_score', 'htft', 'corners', 'cards', 'combo', 'first_scorer',
]);
// Kinds that stay open for betting while the match is in play (see marketRules.getBetBlockReason).
const OPEN_IN_PLAY = new Set([
  'result', 'double_chance', 'dnb', 'handicap', 'odd_even', 'totals', 'team_totals', 'btts', 'correct_score', 'htft',
]);

export function describeMarket(marketId, marketName) {
  let c = classifyMarket(marketId, marketName, {});
  // "Numri i Golave Zakynthos": a per-team total. classifyMarket needs the team names to tell
  // it apart, which a bare market name does not have, so recognise the shape by its prefix.
  if (c.kind === 'other') {
    const n = norm(marketName);
    if (TOTAL_GOALS_PREFIXES.some((p) => n.startsWith(p + ' '))) c = { ...c, kind: 'team_totals' };
  }
  return {
    kind: c.kind,
    period: c.period || null,
    // A rule exists when the kind is settled by the generic code, or the name is one of the extra
    // markets (server/extraMarkets.js); names known to need data / a meaning we lack never count.
    autoSettles: isOfferedShootoutMarket(marketName) || isScorerMarketName(marketName) || !UNSETTLEABLE_NAME.test(norm(marketName)) && (
      (AUTO_SETTLES.has(c.kind) && !((c.kind === 'corners' || c.kind === 'cards') && STATS_UNDECIDABLE.test(stripP1P2(norm(marketName)))))
      || matchExtraMarket(norm(marketName)) || FIRST_GOAL_H1_NAMES.has(norm(marketName)) || FIRST_GOAL_NAMES.has(norm(marketName)) || LAST_GOAL_NAMES.has(norm(marketName)) || EVENT_ORDER_RE.test(norm(marketName))
      || Boolean(nextEventKind(marketName))
      || Boolean(parseProviderMarket(norm(marketName))) || Boolean(nthGoalSpec(norm(marketName)))
    ),
    inPlay: isOfferedShootoutMarket(marketName) || OPEN_IN_PLAY.has(c.kind) || nextEventKind(marketName) || parseProviderMarket(norm(marketName)) ? 'open' : 'blocked',
  };
}

// BET_REQUIRE_SETTLEMENT_RULE=1: refuse (and show as locked) every market that has no
// automatic settlement rule, before the match as well as during it. That is what guarantees
// no accepted ticket can be left open for lack of a way to decide it; the price is that
// markets the system does not recognise disappear from the board. Off by default: look at
// GET /api/admin/market-coverage first to see how many markets that would remove.
export function settlementRuleRequired() {
  return ['1', 'true', 'yes'].includes(String(process.env.BET_REQUIRE_SETTLEMENT_RULE ?? '1').toLowerCase());
}

// Markets with no verifiable live data (corners, cards, timing, players, combos...) are
// ALWAYS closed in play (the one exception: next goal / corner / card by side, see nextEventKind). There is deliberately
// no environment switch to reopen them: a forgotten variable must never do it (a ticket on such a market was accepted live).

// ---- player markets -------------------------------------------------------------------------
// Player markets are NOT offered, with one exception: "Shenon Gol Lojtari" (anytime scorer), before kick-off, in the
// leagues of PLAYER_SCORER_LEAGUES (see playerScorer.js). Everything else about players cannot be settled from the feed
// (it carries scorer names only for some goals), so it is never offered, before kick-off or in play, and in
// "Goli i Parë / i Fundit" only the side options (1 / 2 / a team / no goal) are kept; player-name options are dropped.
const PLAYER_MARKET = /\b(lojtar\w*|shenues\w*|golashenues\w*|autor\w*|scorers?|goalscorers?|players?)\b/;
export const isPlayerMarketName = (name) => PLAYER_MARKET.test(norm(name));
// Markets the board never offers and the coverage report never lists (no way to settle them from our data).
// "A do te kete kohe shtese?" / "Will there be extra time" / "Overtime & goal" / "Winning method": no extra-time data
// in the feed. "Will there be a penalty shootout": no shootout events. ("A do te kete penallti gjate ndeshjes?" / "Will there be a penalty" is hidden too (2026-11-04): the feed's penalty code is unknown, so no PENALTY event is logged and the market could neither be closed at the right moment nor settled; tickets already placed on it stay and are decided by hand.)
// 2026-11-04 (audit): "Menyra Golit te N-te" (how the goal came: no such data), "Goditje Total Pritesi/Udhetuesi" (final shot totals are not stored) and "L/P GPP|GPU" (meaning unconfirmed) have no settlement rule, so they are hidden as well.
// The last three: live-only markets whose options come without a line ("Lart" / "Poshte" only, seen on 40+ live matches), so
// no ticket on them could ever be decided. Hidden like the extra-time / penalty markets.
const HIDDEN_MARKET = /^(fitohet loja (mbas penallt|ne shtese)|menyra e fitores|a do te kete kohe shtese|will there be (an )?extra time\b|overtime\b|winning method\b|will there be an? penalty( shootout)?\??$|a do te kete penallti gjate ndeshjes\??$|sa gola do shenohen nga ekipi (vendas|udhetues)$|lart\/poshte gola aziatike ne pjesen e 1re$|menyra golit te \d+-te$|goditje total (pritesi|udhetuesi)\b|l\/p gp[pu] [\d.]+$)/;
export const isHiddenMarketName = (name) => HIDDEN_MARKET.test(norm(name));
// "Home no bet" (option 1: home win = won, draw = refund, away win = lost) and "Away no bet" (option 2: the same for the
// away side). Only that one option has a confirmed meaning; every other option of these markets (X, or the other side)
// is not offered and cannot be bet on.
const NO_BET_ONLY_OPTION = { 'home no bet': '1', 'away no bet': '2' };
// "A do te kete penallti gjate ndeshjes?" / "Will there be a penalty": only "Po" / "Yes" is offered. A penalty is known to
// have happened from the logged PENALTY events, but "no penalty" cannot be told from a missed event, so "Jo" / "No" is
// never put on the coupon.
const PENALTY_YES_ONLY = /^(will there be an? penalty|a do te kete penallti gjate ndeshjes)\??$/;
const isYesOption = (o) => Boolean(o) && (/^(po|yes)$/.test(norm(o.name)) || /^(po|yes)$/.test(norm(o.id)));
const hasOnlyOptionRule = (marketName) => NO_BET_ONLY_OPTION[norm(marketName)] !== undefined || PENALTY_YES_ONLY.test(norm(marketName));
export const isUnofferedNoBetOption = (marketName, o) => {
  if (PENALTY_YES_ONLY.test(norm(marketName))) return !isYesOption(o);
  const only = NO_BET_ONLY_OPTION[norm(marketName)];
  return only !== undefined && !(o && (norm(o.name) === only || norm(o.id) === only));
};
const NO_GOAL_OPTIONS = new Set(['asnje', 'asnje gol', 'pa gol', 'nuk ka gol', 'no goal', 'none', 'no scorer']);
const SIDE_OPTIONS = new Set(['1', '2', 'x', 'home', 'away', 'draw', 'shtepi', 'mik', 'barazim']);
const teamKey = (v) => norm(v).replace(/[^a-z0-9]+/g, '');
const isGoalOrderMarketName = (name) => GOAL_ORDER_NAMES.has(norm(name));
// True when `option` of the goal-order market is a player name (not a side / team / no goal).
export function isPlayerOption(marketName, option, home, away) {
  if (!isGoalOrderMarketName(marketName)) return false;
  const text = norm(option && (option.name ?? option.id));
  const id = norm(option && option.id);
  if (SIDE_OPTIONS.has(text) || SIDE_OPTIONS.has(id) || NO_GOAL_OPTIONS.has(text)) return false;
  const key = teamKey(text);
  if (key && (key === teamKey(home) || key === teamKey(away))) return false;
  return true;
}
// Removes player markets and player options from a market list (what the board offers).
export function hidePlayerOdds(markets, home, away, row = null) {
  const out = [];
  for (const m of markets || []) {
    // "Shenon Gol Lojtari" stays on the board where it is offered (pre-match, leagues of PLAYER_SCORER_LEAGUES).
    if (isScorerMarketName(m.name) && row && playerScorerOffered(row)) { if ((m.options || []).length) out.push(m); continue; }
    if (isPlayerMarketName(m.name) || isHiddenMarketName(m.name)) continue;
    if (hasOnlyOptionRule(m.name)) {
      const options = (m.options || []).filter((o) => !isUnofferedNoBetOption(m.name, o));
      if (options.length) out.push(options.length === (m.options || []).length ? m : { ...m, options });
      continue;
    }
    if (EVENT_ORDER_RE.test(norm(m.name))) {
      const options = (m.options || []).filter((o) => !isNoSideOption(o));
      if (options.length) out.push(options.length === (m.options || []).length ? m : { ...m, options });
      continue;
    }
    if (!isGoalOrderMarketName(m.name)) { out.push(m); continue; }
    const options = (m.options || []).filter((o) => !isPlayerOption(m.name, o, home, away));
    if (options.length) out.push(options.length === (m.options || []).length ? m : { ...m, options });
  }
  return out;
}

// Market names that are tied to a minute window or a moment ("0-15 minuta", "Minuta e Golit",
// "gol brenda 5 minutash", next goal): closed in play whatever else the name looks like.
const TIMING_MARKET = /\bminut\w*|\bmin\b|\d+\s*['\u2019]|\b(i|e) rradhes|\b(golin|gola|goli) e (rradh|radh)\w*|\bnext goal\b|\bgol(i|a)? ne\b.*\d/;

// "Goli / Korneri / Karton i radhës" (next goal / corner / card): which side produces the NEXT one
// after the bet. The only timing markets that stay open in play: they are settled from the events
// logged AFTER the bet was placed (matchSettlement.js), and only when that log is complete.
export function nextEventKind(marketName) {
  const n = norm(marketName);
  if (!/\br?radh\w*|\bnext\b/.test(n)) return null;
  if (/\b(lojtar\w*|player|minut\w*|min|pjes\w*|half|p[12]|1h|2h|h1|h2|1st|2nd|pas|after)\b|\d+\s*['\u2019]/.test(n)) return null;
  if (/\b(korn\w*|corner\w*)\b/.test(n)) return 'corner';
  if (/\b(karton\w*|card\w*|booking)\b/.test(n)) return 'card';
  if (/\b(gol|golin|goli|gola|goal)\b/.test(n)) return 'goal';
  return null;
}
// The provider's own "next event" markets: "Shënon golin e parë / dytë (skuadra)", "Godet kornen e
// parë", "Merr kartonin e parë". The provider offers the one that is NEXT (first goal at 0-0, second
// goal at 1-0, first corner while there is none ...), so these are open in play exactly while the
// match has n-1 such events. Goals are checked against the live score here; corners and cards need the
// live counters, which bets.js reads at placement.
export function eventOrderOrdinal(marketName) {
  const n = norm(marketName);
  if (/\b(pjes\w*|half|p[12]|minut\w*|lojtar\w*|player)\b/.test(n)) return null;
  const goal = n.match(/^shenon golin e (pare|dyte)\b/);
  if (goal) return { kind: 'goal', n: goal[1] === 'pare' ? 1 : 2 };
  const nthGoal = nthGoalSpec(n); // "Shenon golin e peste (skuadra)": the Nth goal of the match (the half-1 form returned null above)
  if (nthGoal && !nthGoal.half1) return { kind: 'goal', n: nthGoal.n };
  const nthCorner = n.match(/^godet kornen e (pare|dyte|trete|katert|peste|gjashte|shtate|tete|nente|dhjete)\b/);
  if (nthCorner) return { kind: 'corner', n: CORNER_ORDINALS[nthCorner[1]] }; // the Nth corner of the match
  if (/^godet kornen e fundit\b/.test(n)) return { kind: 'corner', n: 0, last: true }; // the final corner of the match
  if (/^merr kartonin e pare\b/.test(n)) return { kind: 'card', n: 1 };
  return null;
}
// 1 / 2 / X (nothing more) or a team name; a player name is not a side.
export function isSideOrNoneSelection(row, selection) {
  const t = norm(selection && (selection.name ?? selection.id));
  const id = norm(selection && selection.id);
  return /^(1|2|x|home|away|draw|asnje|asnje gol|asnje korner|asnje karton|no goal|none|pa gol)$/.test(t)
    || /^(1|2|x|home|away|draw)$/.test(id)
    || t === norm(row && row.home_team) || t === norm(row && row.away_team);
}

// The "last corner" market stays open in play until this minute (afterwards the end is too close).
const LAST_EVENT_CUTOFF_MINUTE = 88;
// First-half goal markets (Nth goal of the first half) close this many minutes into the match: the break is too close.
const FIRST_HALF_GOAL_CUTOFF_MINUTE = 44;

const NOT_VERIFIABLE = 'NOT_VERIFIABLE_LIVE';
const NO_PLAYER_DATA = 'NO_PLAYER_DATA';
const NO_RULE = 'NO_SETTLEMENT_RULE';
const DECIDED = 'OUTCOME_DECIDED';
const ONLY_AT_NIL = 'ONLY_AT_0_0';
const BOTH_HALVES_SCORING = /^(shenon (pritesi|udhetuesi) ne p1\/p2|(pritesi|udhetuesi) shenon ne te dy pjeset)$/;

// A goal-count option of "Numri i Golave" (also per half): exactly N ("2"), a range ("1-2") or N or more
// ("3+"). -> { lo, hi } (hi may be Infinity) or null. Only meaningful inside a goal-count market, where a
// plain digit is a number of goals (not the side 1 / 2 of a 1X2).
export function goalCountOption(selection) {
  const t = norm(selection);
  let m = t.match(/^(\d+)\s*[-\u2013\u2014]\s*(\d+)$/);
  if (m) return { lo: Number(m[1]), hi: Number(m[2]) };
  m = t.match(/^(\d+)\s*\+$/);
  if (m) return { lo: Number(m[1]), hi: Infinity };
  m = t.match(/^(\d+)$/);
  return m ? { lo: Number(m[1]), hi: Number(m[1]) } : null;
}

// Why a bet on `selection` of `market` must be refused for this matches_cache row
// right now, or null if it may be accepted.
//   code: MATCH_FINISHED | FIRST_HALF_OVER | OUTCOME_DECIDED | NOT_VERIFIABLE_LIVE
// Before kick-off nothing here applies (pre-match betting is unrestricted).
const PREMATCH_FILL_ONLY = 'PREMATCH_FILL_ONLY';
export function getBetBlockReason(row, market, selection, now = Date.now(), { allowUnverified } = {}) {
  if (!row) return null;
  const closed = getMarketClosedReason(row, market && market.name, now);
  if (closed) return closed; // MATCH_FINISHED | FIRST_HALF_OVER
  // A penalty is being taken / reviewed: every market of the match is paused until play resumes.
  if (row.id && isPenaltyLocked(row.id, now)) return 'PENALTY_PAUSE';
  // The score just changed: every market of the match waits a few seconds for the new prices (goalPause.js).
  if (row.id && isGoalPaused(row.id, now)) return 'GOAL_PAUSE';

  if (settlementRuleRequired() && !describeMarket(market && market.id, market && market.name).autoSettles) return NO_RULE;
  if (market && isUnofferedEventOrderOption(market.name, selection)) return NO_RULE;

  // Penalty shootout markets: only while the shootout is being played (see shootout.js); hidden otherwise.
  if (market && isShootoutMarket(market.name)) {
    if (!isOfferedShootoutMarket(market.name)) return NO_RULE;
    return shootoutBlockReason(row.id, market.name, selection && (selection.name ?? selection.id), now);
  }

  // Player markets / player options: never offered (no scorer names to settle them with).
  if (market && isHiddenMarketName(market.name)) return NO_RULE;
  if (market && isUnofferedNoBetOption(market.name, selection)) return NO_RULE;
  // "Shenon Gol Lojtari": offered before kick-off for the leagues named in PLAYER_SCORER_LEAGUES only (see playerScorer.js).
  const scorerOffered = market && isScorerMarketName(market.name) && playerScorerOffered(row, now);
  if (!scorerOffered && market && isPlayerMarketName(market.name)) return NO_PLAYER_DATA;
  if (!scorerOffered && market && isPlayerOption(market.name, selection, row.home_team, row.away_team)) return NO_PLAYER_DATA;

  const kickoff = Date.parse(row.start_time);
  if (!Number.isFinite(kickoff) || kickoff > now) return null; // not in play yet

  // Markets of the pre-match fill providers (1-3plus x3p_*, 1xBet x1x_*): pre-match prices, never offered once the match started.
  if (market && /-(x3p|x1x)_/.test(String(market.id || ''))) return PREMATCH_FILL_ONLY;

  // "Scores in both halves" (Shenon Pritesi/Udhetuesi ne P1/P2): in play it is offered ONLY while the match is 0-0. With a
  // goal on the board the price is not worth what the score already says (a goal in P1 leaves one half to go), so it is closed.
  if (market && BOTH_HALVES_SCORING.test(norm(market.name))) {
    const h = Number(row.live_home_score); const a = Number(row.live_away_score);
    if (!Number.isFinite(h) || !Number.isFinite(a) || h !== 0 || a !== 0) return ONLY_AT_NIL;
  }

  // "Shenon Golin e 1|2 Pjesa1" / "Goli i parë në pjesën e parë" (1 / X / 2): the Nth goal of the FIRST HALF.
  // Offered in play only while it can still happen: the first half is running, the goals scored so far are exactly N-1
  // (once the Nth goal is in, the outcome is known), and not in the last minutes before the break. X = no such goal.
  const nthH1 = market && (nthGoalSpec(norm(market.name)) || (FIRST_GOAL_H1_NAMES.has(norm(market.name)) ? { n: 1, half1: true } : null));
  if (nthH1 && nthH1.half1) {
    if (isPastFirstHalf(row, now)) return 'FIRST_HALF_OVER';
    if (!isSideOrNoneSelection(row, selection)) return NOT_VERIFIABLE;
    if (row.live_home_score == null || row.live_away_score == null) return NOT_VERIFIABLE;
    const goalsNow = Number(row.live_home_score) + Number(row.live_away_score);
    if (!Number.isFinite(goalsNow)) return NOT_VERIFIABLE;
    if (goalsNow !== nthH1.n - 1) return DECIDED;
    const minuteNow = parseInt(String(row.live_minute || ''), 10);
    if (Number.isFinite(minuteNow) && minuteNow >= FIRST_HALF_GOAL_CUTOFF_MINUTE) return 'HALF_CLOSING';
    return null;
  }

  // "Goli i Parë" / "Skuadra që shënon e para" (1 / X / 2, X = no goal): the FIRST goal of the match. In play it is offered
  // only while the match is still 0-0 (once a goal is in the outcome is known) and not in the last minutes (80'+);
  // player options never (no scorer names). Settled from the logged goal order.
  const nm = market && norm(market.name);
  if (nm && (FIRST_GOAL_NAMES.has(nm) || FIRST_TEAM_TO_SCORE_NAMES.has(nm))) {
    if (!isSideOrNoneSelection(row, selection)) return NOT_VERIFIABLE;
    if (row.live_home_score == null || row.live_away_score == null) return NOT_VERIFIABLE;
    if (Number(row.live_home_score) + Number(row.live_away_score) !== 0) return DECIDED;
    const minuteNow = parseInt(String(row.live_minute || ''), 10);
    if (Number.isFinite(minuteNow) && minuteNow >= 80) return 'HALF_CLOSING';
    return null;
  }

  // the provider's ordinal "next" markets (first / second goal, first corner, first card)
  const ord = market && eventOrderOrdinal(market.name);
  if (ord) {
    if (!isSideOrNoneSelection(row, selection)) return NOT_VERIFIABLE;
    if (ord.kind === 'goal') {
      if (row.live_home_score == null || row.live_away_score == null) return NOT_VERIFIABLE;
      const goals = Number(row.live_home_score) + Number(row.live_away_score);
      if (!Number.isFinite(goals)) return NOT_VERIFIABLE;
      if (goals !== ord.n - 1) return DECIDED; // not the NEXT goal (already scored / not reached yet)
    }
    if (ord.last) { // last corner: open until the end is too close
      const minute = parseInt(String(row.live_minute || ''), 10);
      return Number.isFinite(minute) && minute < LAST_EVENT_CUTOFF_MINUTE ? null : NOT_VERIFIABLE;
    }
    if (ord.kind === 'corner' && row.live_corners && row.live_corners.fresh && row.live_corners.home + row.live_corners.away >= ord.n) return DECIDED; // the Nth corner is already taken
    return null; // first corner / first card: the counters are checked at placement
  }
  // next goal / corner / card (team): open in play when the option is a side
  if (market && nextEventKind(market.name)) return isSideOrNoneSelection(row, selection) ? null : NOT_VERIFIABLE;
  // every other timing market (minute windows, player, ...) stays closed
  if (market && TIMING_MARKET.test(norm(market.name)) && !parseProviderMarket(norm(market.name))) return NOT_VERIFIABLE;

  const c = classifyMarket(market && market.id, market && market.name, { home: row.home_team, away: row.away_team });
  const sel = selection || {};

  switch (c.kind) {
    case 'result':
    case 'double_chance':
    case 'dnb':
    case 'handicap':
    case 'odd_even':
      return null; // cannot be decided before the end by the score alone

    case 'htft':
      return isPastFirstHalf(row, now) ? 'FIRST_HALF_OVER' : null;

    case 'totals':
    case 'team_totals': {
      const ps = periodScore(row, c.period, now);
      const ou = parseOverUnder(sel.id) || parseOverUnder(sel.name);
      // "Numri i Golave" options (exactly N / a-b / N+): lost once the goals pass the upper bound,
      // won once an open-ended option (N+) is reached; open otherwise.
      const gc = !ou && c.kind === 'totals' ? (goalCountOption(sel.name) || goalCountOption(sel.id)) : null;
      if (ps && gc) {
        const g = ps.h + ps.a;
        return g > gc.hi || (gc.hi === Infinity && g >= gc.lo) ? DECIDED : null;
      }
      if (!ps || !ou) return NOT_VERIFIABLE;
      const goals = c.kind === 'totals' ? ps.h + ps.a : c.side === 'home' ? ps.h : ps.a;
      // Over X: already won once goals pass X. Under X: already lost once goals pass X.
      return goals > ou.point ? DECIDED : null;
    }

    case 'btts': {
      const ps = periodScore(row, c.period, now);
      if (!ps) return NOT_VERIFIABLE;
      return ps.h > 0 && ps.a > 0 ? DECIDED : null; // both have scored: Yes won / No lost
    }

    case 'correct_score': {
      const ps = periodScore(row, c.period, now);
      if (!ps) return NOT_VERIFIABLE;
      const m = String(sel.name || sel.id || '').trim().match(/^(\d+)\s*[-:]\s*(\d+)$/);
      if (!m) return null; // "any other score": not decided by the current score
      return ps.h > Number(m[1]) || ps.a > Number(m[2]) ? DECIDED : null; // already impossible
    }

    // corners, cards, combos and everything unrecognised (player / scorer / timing...)
    default: {
      if (c.kind === 'corners' && market) {
        const ctSpec = cornerTotalsSpec(market.name);
        if (ctSpec) return cornerTotalsReason(sel, row, ctSpec, now);
        if (isCornerRace(market.name)) return cornerRaceReason(sel, row);
      }
      if (c.kind === 'cards' && market && isLiveCardTotals(market.name)) return cardTotalsReason(sel, row);
      if (market) {
        const goalSpec = liveGoalLineSpec(market.name, { home: row.home_team, away: row.away_team });
        if (goalSpec) return goalLineReason(goalSpec, sel, row, now);
        const rangeSpec = liveGoalRangeSpec(market.name);
        if (rangeSpec) return goalRangeReason(rangeSpec, sel, row, now);
        if (isLiveBookingTotals(market.name)) return bookingTotalsReason(sel, row);
        if (isLiveRedCardMarket(market.name)) return redCardReason(row);
      }
      // Every other card market (team cards, halves, bookings of a side, card races ...): no live number decides it for us,
      // so it stays OPEN to the final whistle, priced live by the provider and settled from the final card count.
      if (c.kind === 'cards') return cardFeedLost(row.live_cards) ? NOT_VERIFIABLE : null;
      const spec = parseProviderMarket(norm(market && market.name));
      if (spec) return providerLiveReason(spec, sel, row, now);
      return allowUnverified === true ? null : NOT_VERIFIABLE;
    } // only an explicit test flag; never config
  }
}

// ---- corner markets in play ---------------------------------------------------------------
// The live feed keeps the corner counters current (C1/C2 -> live_statistics, event log in match_events),
// so these corner markets are open in play while that counter is fresh and the option is not already
// decided. Callers attach the counter as row.live_corners = { home, away, fresh } (readLiveCorners).
//   * totals "Lart/Poshtë Korne" / "... Totali" (Lart N+.5 / Sakte N / Poshte N-.5), full time, 1st or 2nd half
//   * "Gara e Korneve": first team to reach N corners; X = neither team reaches N (inferred from the odds: it is the
//     long shot at N=5 and the favourite at N=9)
//   * "Godet kornen e <N-të>": the team that takes the Nth corner of the match
// Anything else about corners (team totals, handicap, ...) stays closed in play.
function cornerTotalsSpec(name) {
  const { period, base } = splitPeriod(norm(name));
  // splitPeriod leaves the ordinal suffix of "Pjesa 1-rë" / "Pjesa 2-të" behind ("re" / "te")
  if (/^lart\s*\/\s*poshte korne( totali)?( (re|te))?$/.test(base)) return { period };
  // the provider's own corner total: options are ranges ("7+", "6-8", "0-5") and exact counts ("8Fiks"); full time only
  return !period && /^shuma total e korneve$/.test(base) ? { period, ranges: true } : null;
}
export const isLiveCornerTotals = (name) => Boolean(cornerTotalsSpec(name));
export const isCornerRace = (name) => /^gara e korneve$/.test(norm(name));
export const isNthCornerMarket = (name) => { const o = eventOrderOrdinal(name); return Boolean(o && o.kind === 'corner' && !o.last); };
// Markets whose in-play check needs the live corner counter (bets.js attaches it and applies the corner lock).
export const isLiveCornerMarket = (name) => isLiveCornerTotals(name) || isCornerRace(name) || isNthCornerMarket(name);

// "Gara e Korneve" option text -> { n, side: 'HOME' | 'AWAY' | 'NONE' } or null. Read from the provider's table
// (rows = the line 5 / 7 / 9, columns = home team | X | away team), so every spelling of "side + line" is accepted:
//   "Universidad de Chile 5", "7 Everton de Vina", "X 9", "1 5", "5 - 1", "2|7", "5 X"
// The line N is the only number besides a 1 / 2 side marker. A text that cannot be read with certainty
// (two numbers that could be either, an unknown word) is NOT guessed: the market stays closed.
export function parseCornerRaceOption(text, home, away) {
  let s = norm(text);
  const nh = home ? norm(home) : ''; const na = away ? norm(away) : '';
  let side = null;
  const inH = nh && s.includes(nh); const inA = na && s.includes(na);
  if (inH && inA) return null;
  if (inH) { side = 'HOME'; s = s.replace(nh, ' '); } else if (inA) { side = 'AWAY'; s = s.replace(na, ' '); }
  const tokens = s.replace(/[|()\-:,]/g, ' ').split(/\s+/).filter(Boolean);
  const isNum = (t) => /^\d+$/.test(t);
  const NONE_WORD = /^(x|draw|barazim|asnje|neither|none)$/;
  const done = (n, sd) => (Number.isFinite(n) && n >= 1 ? { n, side: sd } : null);
  if (side) return tokens.length === 1 && isNum(tokens[0]) ? done(Number(tokens[0]), side) : null;
  if (tokens.length !== 2) return null;
  const [a, b] = tokens;
  const asSide = (t) => (t === '1' ? 'HOME' : t === '2' ? 'AWAY' : NONE_WORD.test(t) ? 'NONE' : null);
  const first = asSide(a) && isNum(b) ? { side: asSide(a), n: Number(b) } : null; // "1 5" / "X 7"
  const second = asSide(b) && isNum(a) ? { side: asSide(b), n: Number(a) } : null; // "5 1" / "7 X"
  if (first && second) return null; // "1 2": could be either way round
  const r = first || second;
  return r ? done(r.n, r.side) : null;
}

// Corner and card markets stay open to the final whistle (owner's decision): only a fresh counter is required,
// no minute cutoff. (The "last corner" market keeps its cutoff: the last one cannot be known before the end.)
const liveCounterFresh = (c) => (c && c.fresh && Number.isFinite(c.home) && Number.isFinite(c.away) ? c : null);
const cornersFresh = (row) => liveCounterFresh(row.live_corners);

// ---- card markets in play -----------------------------------------------------------------
// Same idea as the corner totals: the live feed keeps the card counters current (YC1/YC2/RC1/RC2 ->
// live_statistics.cards_home/away = yellow + red per team), so the plain card COUNT totals are open in
// play while that counter is fresh and the option is not already decided. Callers attach the counter
// as row.live_cards = { home, away, fresh } (readLiveCards in matchSettlement.js).
//   * totals "Lart/Poshtë Kartona" / "Totali i kartonave" / "Kartona Mbi/Nen" (Lart N+.5 / Poshte N-.5 / Sakte N), full time
// Everything else about cards stays closed in play: booking points (yellow 10 / red 25), team totals,
// 1st / 2nd half (needs a half-time snapshot the settlement does not decide), Booking 1x2, red card Po/Jo ...
const CARD_TOTALS_RE = /^(?:(?:lart|mbi) ?\/ ?(?:poshte|nen) kartona|kartona (?:lart|mbi) ?\/ ?(?:poshte|nen)|total(?:i)? (?:i )?kartona(?:ve)?|numri i kartonave)(?: totali)?$/;
export const isLiveCardTotals = (name) => {
  const { period, base } = splitPeriod(norm(name));
  return !period && CARD_TOTALS_RE.test(base);
};

// Booking totals ("Total bookings"): a card count (line under 10: yellow 1, any red 2, owner 20.12) or booking points (line 10
// and over: yellow 10, red 25), the same units extraMarkets.js settles with. Full time only.
const BOOKING_TOTALS_RE = /^total bookings$/;
export const isLiveBookingTotals = (name) => {
  const { period, base } = splitPeriod(norm(name));
  return !period && BOOKING_TOTALS_RE.test(base);
};
// Red card Po / Jo ("Sending off", "Karton i kuq"), whole match, both teams: decided as soon as one is shown.
const RED_CARD_RE = /^(?:sending off|karton i kuq)$/;
export const isLiveRedCardMarket = (name) => {
  const { period, base } = splitPeriod(norm(name));
  return !period && RED_CARD_RE.test(base);
};
export const isLiveCardMarket = (name) => isLiveCardTotals(name) || isLiveBookingTotals(name) || isLiveRedCardMarket(name);

function bookingTotalsReason(sel, row) {
  const lc = cardCounterOrNull(row);
  if (!lc) return null;
  if (cardFeedLost(lc)) return NOT_VERIFIABLE;
  const { yellowHome, yellowAway, redHome, redAway } = lc;
  if (![yellowHome, yellowAway, redHome, redAway].every((v) => Number.isFinite(v) && v >= 0)) return null;
  const ou = parseOverUnder(sel.id) || parseOverUnder(sel.name);
  if (!ou) return NOT_VERIFIABLE;
  const points = ou.point >= 10;
  const value = points ? 10 * (yellowHome + yellowAway) + 25 * (redHome + redAway) : yellowHome + yellowAway + 2 * (redHome + redAway);
  return value > ou.point ? DECIDED : null;
}

function redCardReason(row) {
  const lc = cardCounterOrNull(row);
  if (!lc) return null;
  if (cardFeedLost(lc)) return NOT_VERIFIABLE;
  if (!Number.isFinite(lc.redHome) || !Number.isFinite(lc.redAway)) return null;
  return lc.redHome + lc.redAway > 0 ? DECIDED : null; // a red card is out: Po is certain, Jo is lost
}

// ---- goal lines decided by the live score (half totals, team goals in a half, asian totals) ----
//   "Sa gola shënohen në pjesën e 1 / 2"                 Lart / Poshtë N       (goals of the half)
//   "Sa gola shënon Pritesi / Udhëtuesi në pjesën e 1 / 2"                       (goals of one team in the half)
//   "Lart/Poshtë Gola Aziatikë" (+ "në pjesën N")        Lart / Poshtë N(.25)   (asian line: quarter lines allowed)
// A line is closed as soon as the goals so far reach it (an asian line a quarter earlier, because a quarter line
// already pays half at that point).
export function liveGoalLineSpec(name, { home, away } = {}) {
  const { period, base } = splitPeriod(norm(name));
  let m = base.match(/^sa gola shenohen$/);
  if (m && period) return { period, side: null, asian: false };
  m = base.match(/^sa gola shenon (pritesi|udhetuesi)$/);
  if (m && period) return { period, side: m[1] === 'pritesi' ? 'home' : 'away', asian: false };
  if (/^lart ?\/ ?poshte gola aziatike?$/.test(base)) return { period, side: null, asian: true };
  return null;
}
function goalLineReason(spec, sel, row, now) {
  const ps = periodScore(row, spec.period, now);
  const ou = parseOverUnder(sel.id) || parseOverUnder(sel.name);
  if (!ps || !ou) return NOT_VERIFIABLE;
  const goals = spec.side === 'home' ? ps.h : spec.side === 'away' ? ps.a : ps.h + ps.a;
  return goals >= (spec.asian ? ou.point - 0.25 : ou.point + 0.5) ? DECIDED : null;
}

// "Sasia Golave në Pjesën e 1rë" (options "0-1" / "2-3" / "4+"): the goals of the half fall in one range. A range is lost
// for good once the half's goals are above its upper end; every other range stays open. "4+" can never be decided early.
export function liveGoalRangeSpec(name) {
  const { period, base } = splitPeriod(norm(name));
  return period && /^sasia (?:e )?golave$/.test(base) ? { period } : null;
}
function goalRangeReason(spec, sel, row, now) {
  const ps = periodScore(row, spec.period, now);
  const t = norm(sel.name ?? sel.id);
  const m = t.match(/^(\d+)\s*[-\u2013]\s*(\d+)$/) || t.match(/^(\d+)$/);
  if (!ps || (!m && !/^\d+\s*\+$/.test(t))) return NOT_VERIFIABLE;
  if (!m) return null;
  const upper = Number(m[2] ?? m[1]);
  return ps.h + ps.a > upper ? DECIDED : null;
}

// Card counters only ever go up, so the last known numbers (fresh or not) are enough to see that a card market is already decided.
// With no counter at all (leagues whose feed has no card stats) the market stays OPEN to the final whistle: the provider prices it
// live, and the final card count settles it (a ticket that cannot be settled automatically waits for the operator).
// A counter that WAS delivering and then went silent for CARD_FEED_LOST_MIN minutes (default 10) means the feed is stuck:
// the card markets close until it comes back. A match that never had a counter is not affected (see above).
export const CARD_FEED_LOST_MS = Math.max(1, Number(process.env.CARD_FEED_LOST_MIN ?? 10)) * 60000;
const cardFeedLost = (lc) => Boolean(lc && lc.fresh !== true && Number.isFinite(lc.ageMs) && lc.ageMs > CARD_FEED_LOST_MS);
function cardCounterOrNull(row) {
  const fresh = liveCounterFresh(row.live_cards);
  if (fresh) return fresh;
  const lc = row.live_cards;
  return lc && typeof lc === 'object' && Number.isFinite(Number(lc.home)) && Number.isFinite(Number(lc.away)) ? lc : null;
}

function cardTotalsReason(sel, row) {
  const lc = cardCounterOrNull(row);
  if (!lc) return null;
  if (cardFeedLost(lc)) return NOT_VERIFIABLE;
  const total = cardsCounted(lc.yellowHome, lc.redHome, lc.home, lc.redSecondHome) + cardsCounted(lc.yellowAway, lc.redAway, lc.away, lc.redSecondAway);
  const ou = parseOverUnder(sel.id) || parseOverUnder(sel.name);
  if (ou) return total > ou.point ? DECIDED : null; // Over already won / Under already lost
  const m = norm(sel.name ?? sel.id).match(/^sakte\s+(\d+)$/);
  if (m) return total > Number(m[1]) ? DECIDED : null; // exactly N is lost once there are more
  return NOT_VERIFIABLE;
}

function cornerTotalsReason(sel, row, spec, now) {
  const lc = cornersFresh(row);
  if (!lc) return NOT_VERIFIABLE;
  let total = lc.home + lc.away;
  if (spec.period === 'H2') { // corners of the second half only: final counter minus the half-time snapshot
    if (!isPastFirstHalf(row, now)) total = 0;
    else {
      const ht = Number(row.ht_corners_home) + Number(row.ht_corners_away);
      if (row.ht_corners_home == null || row.ht_corners_away == null || !Number.isFinite(ht) || total < ht) return NOT_VERIFIABLE;
      total -= ht;
    }
  }
  const ou = parseOverUnder(sel.id) || parseOverUnder(sel.name);
  if (ou) return total > ou.point ? DECIDED : null; // Over already won / Under already lost
  const m = norm(sel.name ?? sel.id).match(/^sakte\s+(\d+)$/);
  if (m) return total > Number(m[1]) ? DECIDED : null; // exactly N is lost once there are more
  if (spec.ranges) return cornerRangeReason(norm(sel.name ?? sel.id), total);
  return NOT_VERIFIABLE;
}

// "Shuma total e korneve" options: "N+" (won once reached), "A-B" (lost once above B), "NFiks" (exactly N, lost once above N).
function cornerRangeReason(text, total) {
  let m = text.match(/^(\d+)\s*\+$/);
  if (m) return total >= Number(m[1]) ? DECIDED : null;
  m = text.match(/^(\d+)\s*[-\u2013]\s*(\d+)$/);
  if (m) return total > Number(m[2]) ? DECIDED : null;
  m = text.match(/^(\d+)\s*fiks$/);
  if (m) return total > Number(m[1]) ? DECIDED : null;
  return NOT_VERIFIABLE;
}

function cornerRaceReason(sel, row) {
  const lc = cornersFresh(row);
  if (!lc) return NOT_VERIFIABLE;
  const o = parseCornerRaceOption(sel.name ?? sel.id, row.home_team, row.away_team);
  if (!o) return NOT_VERIFIABLE;
  return lc.home >= o.n || lc.away >= o.n ? DECIDED : null; // somebody already reached N: the race is over
}

// In-play check for the provider's own markets (providerMarkets.js): closed once the outcome is fixed
// by what has already happened, or when the time window of the market is about to end.
const WINDOW_MARGIN_SECONDS = 90;
function clockSeconds(row) {
  const m = String(row.live_minute || '').match(/^(\d+)(?::(\d{1,2}))?/);
  return m ? Number(m[1]) * 60 + (m[2] ? Number(m[2]) : 0) : null;
}
function providerLiveReason(spec, sel, row, now) {
  const s = liveScore(row);
  if (!s) return NOT_VERIFIABLE;
  const selText = norm(sel.name ?? sel.id);
  switch (spec.type) {
    case 'team_goals': {
      const o = teamGoalsOption(selText); if (!o) return NOT_VERIFIABLE;
      const g = spec.side === 'HOME' ? s.h : s.a;
      return (o.plus ? g >= o.n : g > o.n) ? DECIDED : null; // fixed already: reached N+ / passed N
    }
    case 'team_scores': {
      const past = isPastFirstHalf(row, now);
      if (spec.half === 1) {
        if (past) return 'FIRST_HALF_OVER';
        return (spec.side === 'HOME' ? s.h : s.a) > 0 ? DECIDED : null;
      }
      const ps2 = periodScore(row, 'H2', now); if (!ps2) return NOT_VERIFIABLE;
      const g2 = spec.side === 'HOME' ? ps2.h : ps2.a;
      if (spec.half === 2) return g2 > 0 ? DECIDED : null; // already scored in P2: Po is certain
      // both halves: needs a first-half goal AND a second-half goal
      if (!past) return null;
      const g1 = (spec.side === 'HOME' ? s.h : s.a) - g2;
      return g1 <= 0 || g2 > 0 ? DECIDED : null; // no goal in P1 (lost) or both done (won)
    }
    case 'btts_half': {
      if (spec.half === 1) {
        if (isPastFirstHalf(row, now)) return 'FIRST_HALF_OVER';
        return s.h > 0 && s.a > 0 ? DECIDED : null;
      }
      const ps2 = periodScore(row, 'H2', now); if (!ps2) return NOT_VERIFIABLE;
      return ps2.h > 0 && ps2.a > 0 ? DECIDED : null;
    }
    case 'result_btts':
      return /^[12x]\s*\|\s*jg$/.test(selText) && s.h > 0 && s.a > 0 ? DECIDED : null; // both scored: JG is lost
    case 'goal_before':
    case 'rf_at': {
      const clock = clockSeconds(row);
      if (clock == null) return NOT_VERIFIABLE;
      if (clock >= spec.minute * 60 - WINDOW_MARGIN_SECONDS) return 'WINDOW_CLOSED'; // too close to (or past) the cut-off
      if (spec.type === 'goal_before') {
        const goals = spec.side === 'HOME' ? s.h : spec.side === 'AWAY' ? s.a : s.h + s.a;
        return goals >= spec.k ? DECIDED : null; // that goal has already been scored in time
      }
      return null;
    }
    default: // result_goals: a result can still change, never fixed by the score
      return null;
  }
}

// Human-readable text for the API error and the log line.
export function describeBlockReason(code) {
  switch (code) {
    case 'MATCH_FINISHED': return 'the match has finished';
    case 'FIRST_HALF_OVER': return 'the first half is over';
    case 'PENALTY_PAUSE': return 'a penalty is being taken, betting is paused until play resumes';
    case 'GOAL_PAUSE': return 'a goal was just scored, betting reopens in a few seconds with the new odds';
    case 'HALF_CLOSING': return 'the first half is about to end, this market is closed';
    case 'ONLY_AT_0_0': return 'this market is offered in play only while the score is 0-0';
    case 'OUTCOME_DECIDED': return 'the outcome is already decided by the current score';
    case 'NO_PLAYER_DATA': return 'player odds are not offered (the feed does not provide player names)';
    case 'NO_SETTLEMENT_RULE': return 'this market cannot be settled automatically, so it is not offered';
    case 'PREMATCH_FILL_ONLY': return 'this market comes from a pre-match provider and is closed once the match starts';
    case 'NOT_VERIFIABLE_LIVE': return 'this market cannot be verified against live data, so it is only open before kick-off';
    case 'REGULAR_TIME_OVER': return 'regular time is over (extra time / penalties): markets are settled on the 90-minute score and are closed';
    case 'WINDOW_CLOSED': return 'the time window of this market is about to end or has ended';
    default: return 'it is closed';
  }
}
