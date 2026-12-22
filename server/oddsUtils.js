// Shared logic for turning a raw The Odds API event into our Match/Market
// shape, and for resolving a single (marketKey, selectionId) back to its
// current best price. Used by both routes/matches.js (listing) and
// routes/bets.js (server-side verification at bet placement time).
//
// IMPORTANT: `id` fields (marketId, selectionId) are always kept in their
// original English/API-derived form (HOME/AWAY/DRAW, "Over-2.5", etc.) —
// these are internal keys used for settlement matching in routes/admin.js
// and must never change. Only the human-facing `name` fields are
// translated to Albanian. Never parse business logic out of `name`.

import { getBetBlockReason, settlementRuleRequired, hidePlayerOdds } from './marketRules.js';
import { certainOutcomeReason } from './liveCertainty.js';
import { displayClubName } from './fixtureDedupe.js';

export const MARKET_LABELS = {
  h2h: { name: '1X2 - Fituesi', category: 'main' },
  totals: { name: 'Totali i Golave', category: 'goals' },
  btts: { name: 'Të dy Skuadrat Shënojnë', category: 'goals' },
  double_chance: { name: 'Shans i Dyfishtë', category: 'main' },
  draw_no_bet: { name: 'Barazimi = Rimbursim', category: 'main' },
  spreads: { name: 'Hendikep Asian', category: 'handicap' },
};

// Any market key NOT in MARKET_LABELS above still gets rendered — it just
// falls back to an auto-generated label instead of a hand-translated one.
// This is what makes market rendering "source-agnostic": if the account's
// plan tier unlocks more of The Odds API's markets (or a future provider
// sends extra market keys) they show up automatically, with no code change
// required here or in the frontend (MatchDetail.tsx already iterates
// match.markets[] generically — see components/MatchDetail.tsx).
// When the provider supplies its own market label/category (LondonPro365
// does, with ~100 distinct markets), that wins so every market shows with
// its real name and its real grouping tab.
export function getMarketMeta(key, label, category) {
  if (label) return { name: label, category: category || (MARKET_LABELS[key] && MARKET_LABELS[key].category) || 'other' };
  if (MARKET_LABELS[key]) return MARKET_LABELS[key];
  const name = key
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  return { name, category: 'other' };
}

export function outcomeId(marketKey, outcome, ev) {
  if (marketKey === 'h2h' || marketKey === 'double_chance' || marketKey === 'draw_no_bet') {
    if (outcome.name === ev.home_team) return 'HOME';
    if (outcome.name === ev.away_team) return 'AWAY';
    if (outcome.name === 'Draw') return 'DRAW';
    return outcome.name.replace(/\s+/g, '_');
  }
  if (outcome.point !== undefined) return `${outcome.name}-${outcome.point}`;
  return outcome.name;
}

// Translate a raw API outcome into its Albanian display label.
// `id` is the stable outcomeId already computed above — we branch on that
// (not on raw English strings) so this stays correct even if the API's
// wording changes slightly between bookmakers.
function translateOutcomeName(marketKey, id, outcome, ev) {
  if (marketKey === 'h2h') {
    if (id === 'HOME') return ev.home_team;
    if (id === 'AWAY') return ev.away_team;
    if (id === 'DRAW') return 'Barazim';
    return outcome.name;
  }

  if (marketKey === 'totals') {
    const side = outcome.name === 'Over' ? 'Mbi' : outcome.name === 'Under' ? 'Nën' : outcome.name;
    return `${side} ${outcome.point}`;
  }

  if (marketKey === 'btts') {
    if (outcome.name === 'Yes') return 'Po';
    if (outcome.name === 'No') return 'Jo';
    return outcome.name;
  }

  if (marketKey === 'draw_no_bet') {
    if (id === 'HOME') return ev.home_team;
    if (id === 'AWAY') return ev.away_team;
    return outcome.name;
  }

  if (marketKey === 'double_chance') {
    // Best-effort phrase translation: swap in team names / "Barazim" for
    // whichever tokens the bookmaker's outcome name contains. Falls back
    // to the raw API text if nothing recognizable is found.
    const raw = outcome.name;
    const hasHome = raw.includes(ev.home_team);
    const hasAway = raw.includes(ev.away_team);
    const hasDraw = /draw/i.test(raw);
    if (hasHome && hasDraw) return `${ev.home_team} ose Barazim`;
    if (hasAway && hasDraw) return `${ev.away_team} ose Barazim`;
    if (hasHome && hasAway) return `${ev.home_team} ose ${ev.away_team}`;
    return raw;
  }

  if (marketKey === 'spreads') {
    const team = outcome.name === ev.home_team ? ev.home_team : outcome.name === ev.away_team ? ev.away_team : outcome.name;
    const point = outcome.point > 0 ? `+${outcome.point}` : outcome.point;
    return `${team} (${point})`;
  }

  return outcome.point !== undefined ? `${outcome.name} ${outcome.point}` : outcome.name;
}

// Merge every bookmaker's view into one market per key, keeping the BEST
// (highest) price per outcome across bookmakers.
// Odds Engine: diff best-price-per-outcome between the previously stored
// event and the freshly fetched one, and return one row per outcome whose
// price actually moved — for the caller to persist into odds_history.
// Pure/DB-free so it's directly unit-testable (see tests/oddsUtils.test.js).
export function diffOddsChanges(matchId, oldEv, newEv) {
  function bestPrices(ev) {
    const best = new Map(); // marketKey -> Map(outcomeId -> {price, marketId})
    for (const bookmaker of ev?.bookmakers || []) {
      for (const market of bookmaker.markets || []) {
        if (!best.has(market.key)) best.set(market.key, new Map());
        const outMap = best.get(market.key);
        for (const outcome of market.outcomes || []) {
          const id = outcomeId(market.key, outcome, ev);
          const existing = outMap.get(id);
          if (!existing || outcome.price > existing) outMap.set(id, outcome.price);
        }
      }
    }
    return best;
  }

  const oldBest = bestPrices(oldEv);
  const newBest = bestPrices(newEv);
  const changes = [];

  for (const [marketKey, outMap] of newBest.entries()) {
    for (const [selectionId, newPrice] of outMap.entries()) {
      const oldPrice = oldBest.get(marketKey)?.get(selectionId) ?? null;
      if (oldPrice !== null && Math.abs(oldPrice - newPrice) < 0.001) continue; // unchanged
      changes.push({
        matchId,
        marketId: `${matchId}-${marketKey}`,
        selectionId,
        oldOdds: oldPrice,
        newOdds: newPrice,
      });
    }
  }
  return changes;
}

// Defensive status normalization at the API boundary (requirement: a stale
// scraped LIVE/UPCOMING flag must never contradict the real kickoff time —
// an old match must never be shown as UPCOMING just because some upstream
// write never flipped its status).
//   future kickoff        -> UPCOMING (always, regardless of any stale flag)
//   DB/source says FINISHED -> FINISHED
//   otherwise (past kickoff, not finished) -> LIVE
// A football match is over long before this (90' + extra time + penalties + breaks
// is under ~3h). A row that is still not FINISHED this long after kickoff has been
// abandoned by the feed (never got live data, or the server was down when it
// ended), so it must not keep showing as LIVE -- or stay bettable -- for days.
export const MAX_LIVE_AGE_MS = Math.max(
  2 * 60 * 60 * 1000,
  Number(process.env.LIVE_MAX_AGE_HOURS || 4) * 60 * 60 * 1000
);

export function isStaleLive(startTime, dbStatus, now = Date.now()) {
  if (dbStatus === 'FINISHED') return false;
  const kickoff = Date.parse(startTime);
  return !Number.isNaN(kickoff) && kickoff <= now && now - kickoff > MAX_LIVE_AGE_MS;
}

function normalizeStatus(startTime, dbStatus) {
  const kickoff = Date.parse(startTime);
  if (!Number.isNaN(kickoff) && kickoff > Date.now()) return 'UPCOMING';
  if (dbStatus === 'FINISHED') return 'FINISHED';
  if (isStaleLive(startTime, dbStatus)) return 'FINISHED';
  return 'LIVE';
}

// A price this low can never be a genuine 1X2/market quote — it would mean
// zero margin AND zero payout for backing that outcome, something no
// bookmaker offers. The provider actually uses exactly this value as its
// "market temporarily suspended" placeholder (e.g. around a goal/VAR check
// while it recalculates), with no separate flag anywhere in the feed to
// say so — so a price this low is the only signal we get. Treated as
// suspended rather than filtered out entirely so the market still shows
// (with its real name/selections) but visibly un-bettable, instead of
// silently vanishing.
const SUSPENDED_PRICE_THRESHOLD = 1.01;
function isSuspendedPrice(price) {
  return typeof price === 'number' && Number.isFinite(price) && price <= SUSPENDED_PRICE_THRESHOLD;
}

// Wall-clock estimate of the match minute from the kickoff time, used only
// when the provider gave no minute. Football-shaped: first half runs ~45
// (+ a few minutes' stoppage), half-time ~15, second half resumes around
// kickoff+62 at minute 46. The window right after the first half
// (kickoff+49..61) is genuinely ambiguous (stoppage vs half-time) so it
// yields no estimate rather than a wrong number; past ~kickoff+112 (extra
// time/long delays) there is no estimate either.
export function estimateLiveMinute(startTime, liveStatus, now = Date.now()) {
  const kickoff = Date.parse(startTime);
  if (Number.isNaN(kickoff)) return undefined;
  const elapsed = Math.floor((now - kickoff) / 60000);
  if (elapsed < 0) return undefined;
  const raw = (liveStatus || '').toString().toUpperCase().trim();
  const firstHalf = !raw || raw === '1H' || raw === 'FIRST_HALF';
  const secondHalf = raw === '2H' || raw === 'SECOND_HALF';
  if (firstHalf && elapsed <= 45) return String(elapsed);
  if (firstHalf && elapsed <= 48) return '45+';
  const secondHalfPlausible = elapsed >= 62 || (secondHalf && elapsed >= 48);
  if ((firstHalf || secondHalf) && secondHalfPlausible && elapsed <= 112) {
    const minute = Math.max(46, 46 + (elapsed - 62));
    return minute > 90 ? '90+' : String(minute);
  }
  return undefined;
}

// The provider files corner markets under "Korne", "Kornet" and (one family with English names, e.g. "Total corners (10.5)")
// even under "Kryesore". They all belong in ONE tab. Only the tab changes: the market name stays as sent, because ticket
// legs and their settlement rules are keyed on it.
export function marketCategory(name, category) {
  if (/korn|corner/i.test(String(name || '')) && !/card|karton|booking/i.test(String(name || ''))) return 'Korne';
  return /^kornet?$/i.test(String(category || '')) ? 'Korne' : category;
}

// LondonPro365's "Handikap" (canonical key spreads) arrives as bare options "1 -0.25" / "2 -0.25": BOTH carry the HOME line
// (the prices prove it, 16.12.2026 Sant Andreu - Valencia: "1 1" 1.11 / "2 1" 5.56, "1 -2.5" 5.75 / "2 -2.5" 1.10 -- so
// "2 -2.5" is the away team +2.5). Settlement reads "2 X" as away X, the opposite sign, so this market is not offered
// (not on the board, cannot be bet). The 1-3plus Asian handicap (signed per side: "1 -0.5" / "2 +0.5") fills in for it.
const BARE_SIDE_LINE = /^[12]\s+[+-]?\d+(?:[.,]\d+)?$/;
// The same shape in LondonPro365's other Asian handicaps ("Handikap Aziatik", "Handikap - Pjesa 1rë", "Handikap Aziatik
// Pjesa 2-të", "Handika Aziatik Korne Pj1" ...: "1 -0.25" next to "2 -0.25"): closed too until their prices confirm which
// side the line belongs to. The European handicap ("1 0:1") and the fill providers' markets (x3p_ / x1x_) are not touched.
const ASIAN_HANDICAP_NAME = /handika/i;
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export function isUnsignedHomeLineHandicap(market) {
  if (!market) return false;
  const key = String(market.key || '');
  if (/^x3p_|^x1x_/.test(key)) return false;
  const name = fold(market.label || key);
  const isHandicap = key === 'spreads' || (ASIAN_HANDICAP_NAME.test(name) && !/europ/i.test(name));
  if (!isHandicap) return false;
  const outs = market.outcomes || [];
  return outs.length > 0 && outs.every((o) => o && o.point === undefined && BARE_SIDE_LINE.test(String(o.name || '').trim()));
}

export function mapEventToMatch(row) {
  const ev = JSON.parse(row.raw_json);
  const marketMap = new Map(); // key -> { label, category, outMap }

  for (const bookmaker of ev.bookmakers || []) {
    for (const market of bookmaker.markets || []) {
      if (isUnsignedHomeLineHandicap(market)) continue;
      if (!marketMap.has(market.key)) {
        marketMap.set(market.key, { label: market.label, category: market.category, outMap: new Map() });
      }
      const entry = marketMap.get(market.key);
      if (!entry.label && market.label) entry.label = market.label;
      if (!entry.category && market.category) entry.category = market.category;
      for (const outcome of market.outcomes || []) {
        const id = outcomeId(market.key, outcome, ev);
        const existing = entry.outMap.get(id);
        if (!existing || outcome.price > existing.odds) {
          entry.outMap.set(id, {
            id,
            name: translateOutcomeName(market.key, id, outcome, ev),
            odds: outcome.price,
            bookmaker: bookmaker.title,
            point: outcome.point,
            suspended: isSuspendedPrice(outcome.price),
          });
        }
      }
    }
  }

  const allMarkets = Array.from(marketMap.entries()).map(([key, entry]) => {
    const meta = getMarketMeta(key, entry.label, entry.category);
    const options = sortOptions(key, Array.from(entry.outMap.values()));
    return {
      id: `${row.id}-${key}`,
      marketKey: key,
      name: meta.name,
      category: marketCategory(meta.name, meta.category),
      options,
      // Whole market flagged suspended only when EVERY outcome is at the
      // placeholder price — if even one outcome has a real price the
      // market itself is live, just that one selection isn't (rare, but
      // possible mid-recalculation).
      suspended: options.length > 0 && options.every((o) => o.suspended),
    };
  });
  // Player markets / player options are not offered: the feed gives no player names to settle them.
  const markets = hidePlayerOdds(allMarkets, row.home_team, row.away_team, row);

  const status = normalizeStatus(row.start_time, row.status);

  // Estimated minute, ONLY as a fallback for when the provider hasn't
  // returned a confirmed live_minute (this genuinely happens -- the
  // /ajax/livegame/{id} detail can come back with no markets, e.g. during a
  // suspension or when the provider rate-limits, and the field stays empty
  // for the rest of the match). See estimateLiveMinute for the rules; the
  // result is flagged currentMinuteEstimated so the UI can show a "~".
  const estimatedMinute = status === 'LIVE' && !row.live_minute
    ? estimateLiveMinute(row.start_time, row.live_status)
    : undefined;

  // While the match is in play, every option is run through the SAME verification the
  // bet route enforces (marketRules.getBetBlockReason): closed first-half markets,
  // outcomes the live score already decides, markets we cannot verify live. Blocked
  // options are flagged suspended (the UI renders those as locked) and the market
  // carries the reason. This is only so the board never offers them as bettable --
  // the server-side check at placement is what actually protects.
  const openMarkets = (status === 'LIVE' || settlementRuleRequired())
    ? markets.map((m) => {
        const reasons = m.options.map((o) => getBetBlockReason(row, { id: m.id, name: m.name }, { id: o.id, name: o.name })
          || (status === 'LIVE' ? certainOutcomeReason(row, { id: m.id, name: m.name }, { id: o.id, name: o.name }) : null));
        if (!reasons.some(Boolean)) return m;
        const allBlocked = reasons.every(Boolean);
        return {
          ...m,
          suspended: m.suspended || allBlocked,
          closedReason: allBlocked ? reasons[0] : undefined,
          options: m.options.map((o, i) => (reasons[i] ? { ...o, suspended: true } : o)),
        };
      })
    : markets;

  return {
    id: row.id,
    league: row.league,
    leagueId: row.league_id ?? undefined,
    countryId: row.country_id ?? undefined,
    homeTeam: displayClubName(row.home_team),
    awayTeam: displayClubName(row.away_team),
    // Real crest URL when the source provider supplies one (API-Football
    // does; The Odds API and others don't). Left undefined otherwise —
    // never filled with a stock/placeholder image here, the frontend
    // decides how to render the "no logo" case.
    apiId: ev.apiId || undefined, // provider id of the real match (stored, not used for linking yet)
    homeTeamLogo: ev.home_team_logo || undefined,
    awayTeamLogo: ev.away_team_logo || undefined,
    startTime: row.start_time,
    status,
    markets: openMarkets,
    bookmakerCount: (ev.bookmakers || []).length,
    liveHomeScore: row.live_home_score ?? undefined,
    liveAwayScore: row.live_away_score ?? undefined,
    currentMinute: row.live_minute ?? estimatedMinute,
    currentMinuteEstimated: !row.live_minute && estimatedMinute !== undefined ? true : undefined,
    // Server-side reference timestamp (ms epoch) for when currentMinute was
    // last actually observed to change — see
    // migrations/0002_live_minute_updated_at.sql. Only meaningful alongside
    // a real (non-estimated) live_minute; the estimated fallback above has
    // no matching "received at" moment to anchor to.
    currentMinuteUpdatedAt: row.live_minute && row.live_minute_updated_at != null
      ? Number(row.live_minute_updated_at) : undefined,
    liveStatus: row.live_status ?? undefined,
    score: status === 'FINISHED' && row.result_home !== null && row.result_away !== null
      ? { home: row.result_home, away: row.result_away, htHome: 0, htAway: 0, homeYellowCards: 0, awayYellowCards: 0, homeCorners: 0, awayCorners: 0, scorers: [] }
      : undefined,
  };
}

// Bookmakers don't report outcomes in a consistent order (some list Draw
// first, some list Away first, etc.). Force a fixed, predictable order per
// market so "1 / X / 2" always renders left-to-right as Home / Draw / Away
// — never scrambled — and so totals/handicap lines read naturally too.
function sortOptions(marketKey, options) {
  if (marketKey === 'h2h') {
    const order = { HOME: 0, DRAW: 1, AWAY: 2 };
    return [...options].sort((a, b) => (order[a.id] ?? 99) - (order[b.id] ?? 99));
  }
  if (marketKey === 'totals') {
    // Keep grouped by line, Over before Under: "Mbi 2.5" then "Nën 2.5"
    return [...options].sort((a, b) => {
      const pointDiff = (a.point ?? 0) - (b.point ?? 0);
      if (pointDiff !== 0) return pointDiff;
      return a.id.startsWith('Over') ? -1 : b.id.startsWith('Over') ? 1 : 0;
    });
  }
  if (marketKey === 'spreads') {
    return [...options].sort((a, b) => (a.point ?? 0) - (b.point ?? 0));
  }
  return options;
}

// Look up the current BEST price for a specific marketId + selectionId
// against a raw cached event row. Returns null if not found (e.g. market
// closed, odds moved off the board, bad client data).
export function resolveCurrentOdds(row, marketId, selectionId) {
  const found = resolveCurrentSelection(row, marketId, selectionId);
  return found ? found.odds : null;
}

// Same lookup, but also returns the SERVER-side market name (the client-sent one
// is untrusted) so period rules can be applied to the market being bet on.
export function resolveCurrentSelection(row, marketId, selectionId) {
  const match = mapEventToMatch(row);
  const market = match.markets.find((m) => m.id === marketId);
  if (!market) return null;
  const option = market.options.find((o) => o.id === selectionId);
  return option ? { odds: option.odds, marketName: market.name, selectionName: option.name } : null;
}
