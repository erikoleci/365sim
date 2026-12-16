import type { Market, MarketOption, Match as ServerMatch } from '../../types';
import { LEAGUES, TEAMS_BY_LEAGUE } from './data';
import type { LiveStatus, Match, MatchEvent, OddsBook, SideStats, Team } from './types';

const normalize = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const hash = (text: string) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const round2 = (value: number) => Number(value.toFixed(2));

const TEAM_INDEX = new Map<string, Team>();
Object.values(TEAMS_BY_LEAGUE)
  .flat()
  .forEach((team) => TEAM_INDEX.set(normalize(team.name), team));

const LEAGUE_INDEX = new Map<string, { id: string; name: string; country: string; hue: number }>(
  LEAGUES.map((league) => [normalize(league.name), league]),
);

const initials = (name: string) => {
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length === 1) return name.slice(0, 3).toUpperCase();
  return words
    .slice(-2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
};

/**
 * Team identity for a provider name. Known clubs keep their dataset ratings; unknown ones get a
 * stable synthetic rating from their name, so repeated ticks always describe the same team.
 */
export function resolveTeam(name: string, leagueId: string, slot: number): Team {
  const key = normalize(name || 'skuader');
  const direct = TEAM_INDEX.get(key);
  if (direct) return direct;

  for (const [candidate, team] of TEAM_INDEX) {
    if (candidate.includes(key) || key.includes(candidate)) return team;
  }

  const seed = hash(key);
  return {
    id: `${leagueId}-x${slot}-${key}`,
    name: name || 'Skuadër',
    short: initials(name || 'SK'),
    attack: round2(0.86 + ((seed % 55) / 100)),
    defense: round2(0.86 + (((seed >> 7) % 55) / 100)),
    hue: seed % 360,
  };
}

export function resolveLeague(server: ServerMatch): { id: string; name: string; country: string; hue: number } {
  const byName = LEAGUE_INDEX.get(normalize(server.league || ''));
  if (byName) return byName;
  const label = server.league || 'Të tjera';
  return { id: `other-${normalize(label)}`, name: label, country: '', hue: hash(label) % 360 };
}

/* ------------------------------------------------------------------ odds ---- */

export interface ExtractedOdds {
  home?: number;
  draw?: number;
  away?: number;
  over25?: number;
  under25?: number;
  bttsYes?: number;
  bttsNo?: number;
  cornersLine?: number;
  cornersOver?: number;
  cornersUnder?: number;
  cardsLine?: number;
  cardsOver?: number;
  cardsUnder?: number;
}

/** A suspended or nonsense price is not a price: it counts as missing, so provider 2 can fill it. */
function optionPrice(option?: MarketOption): number | undefined {
  if (!option || option.suspended) return undefined;
  const value = Number(option.odds);
  if (!Number.isFinite(value) || value <= 1 || value > 60) return undefined;
  return round2(value);
}

const lineOf = (text: string): number | undefined => {
  const match = text.match(/(\d+(?:[.,]\d+)?)/);
  if (!match) return undefined;
  const value = Number(match[1].replace(',', '.'));
  return Number.isFinite(value) ? value : undefined;
};

const pickOption = (market: Market, patterns: RegExp[]): MarketOption | undefined =>
  market.options.find((option) => patterns.some((pattern) => pattern.test(`${option.id} ${option.name}`)));

const isCorners = (market: Market) => /korn|corner/i.test(`${market.id} ${market.name} ${market.category}`);
const isCards = (market: Market) => /karton|\bcards?\b|booking/i.test(`${market.id} ${market.name} ${market.category}`);
const isTotals = (market: Market) => /total|over\/under|gola/i.test(`${market.id} ${market.name}`) && !isCorners(market) && !isCards(market);
const isBtts = (market: Market) => /btts|both teams|dy skuadrat|gg\/ng/i.test(`${market.id} ${market.name}`);
const isH2h = (market: Market) => /h2h|1x2|fituesi|match winner|rezultat final/i.test(`${market.id} ${market.name}`);

/** Reads every price provider 1 supplies. Anything absent stays `undefined` for provider 2. */
export function extractOdds(server: ServerMatch): ExtractedOdds {
  const result: ExtractedOdds = {};
  const markets = Array.isArray(server.markets) ? server.markets : [];

  const h2h = markets.find(isH2h);
  if (h2h) {
    result.home = optionPrice(pickOption(h2h, [/^home\b/, /\bhome\b/, /^1$/]));
    result.draw = optionPrice(pickOption(h2h, [/\bdraw\b/, /^x$/]));
    result.away = optionPrice(pickOption(h2h, [/^away\b/, /\baway\b/, /^2$/]));
  }

  const totals = markets.filter(isTotals);
  const totals25 = totals.find((market) => lineOf(`${market.name} ${market.options.map((o) => o.name).join(' ')}`) === 2.5) ?? totals[0];
  if (totals25) {
    result.over25 = optionPrice(pickOption(totals25, [/\bover\b/, /mbi\b/, /lart\b/]));
    result.under25 = optionPrice(pickOption(totals25, [/\bunder\b/, /nën\b/, /poshtë\b/]));
  }

  const btts = markets.find(isBtts);
  if (btts) {
    result.bttsYes = optionPrice(pickOption(btts, [/\byes\b/, /^po$/]));
    result.bttsNo = optionPrice(pickOption(btts, [/\bno\b/, /^jo$/]));
  }

  const corners = markets.find(isCorners);
  if (corners) {
    result.cornersLine = lineOf(`${corners.name} ${corners.options.map((o) => o.name).join(' ')}`);
    result.cornersOver = optionPrice(pickOption(corners, [/\bover\b/, /mbi\b/, /lart\b/]));
    result.cornersUnder = optionPrice(pickOption(corners, [/\bunder\b/, /nën\b/, /poshtë\b/]));
  }

  const cards = markets.find(isCards);
  if (cards) {
    result.cardsLine = lineOf(`${cards.name} ${cards.options.map((o) => o.name).join(' ')}`);
    result.cardsOver = optionPrice(pickOption(cards, [/\bover\b/, /mbi\b/, /lart\b/]));
    result.cardsUnder = optionPrice(pickOption(cards, [/\bunder\b/, /nën\b/, /poshtë\b/]));
  }

  return result;
}

/* ------------------------------------------------------------- statistics ---- */

/** Counters provider 1 really sends (score, corners, cards). Everything else stays undefined. */
function providerStats(server: ServerMatch): { home: Partial<SideStats>; away: Partial<SideStats> } {
  const score = server.score;
  const home: Partial<SideStats> = {};
  const away: Partial<SideStats> = {};

  const homeGoals = server.liveHomeScore ?? score?.home;
  const awayGoals = server.liveAwayScore ?? score?.away;
  if (Number.isFinite(homeGoals)) home.goals = Number(homeGoals);
  if (Number.isFinite(awayGoals)) away.goals = Number(awayGoals);

  if (Number.isFinite(score?.homeCorners)) home.corners = Number(score?.homeCorners);
  if (Number.isFinite(score?.awayCorners)) away.corners = Number(score?.awayCorners);
  if (Number.isFinite(score?.homeYellowCards)) home.yellow = Number(score?.homeYellowCards);
  if (Number.isFinite(score?.awayYellowCards)) away.yellow = Number(score?.awayYellowCards);

  return { home, away };
}

/**
 * Provider 2's model: possession, shots, xG and the counters provider 1 may omit. Derived from the
 * team ratings and the minute played, so a gap never shows as a blank cell.
 */
function modelStats(home: Team, away: Team, minute: number, goals: { home: number; away: number }) {
  const played = clamp(minute, 0, 90) / 90;
  const edge = clamp((home.attack - away.defense) - (away.attack - home.defense), -0.8, 0.8);
  const possession = Math.round(clamp(50 + edge * 26, 34, 66));
  const homeShots = Math.round(clamp((11 + edge * 8) * played, 0, 26));
  const awayShots = Math.round(clamp((10 - edge * 8) * played, 0, 24));

  return {
    home: {
      possession,
      shots: Math.max(homeShots, goals.home),
      onTarget: Math.max(Math.round(homeShots * 0.36), goals.home),
      xg: round2(Math.max(homeShots * 0.11, goals.home * 0.4)),
      corners: Math.round(clamp(5.6 * played, 0, 12)),
      yellow: Math.round(clamp(1.9 * played, 0, 6)),
      red: 0,
    },
    away: {
      possession: 100 - possession,
      shots: Math.max(awayShots, goals.away),
      onTarget: Math.max(Math.round(awayShots * 0.34), goals.away),
      xg: round2(Math.max(awayShots * 0.1, goals.away * 0.38)),
      corners: Math.round(clamp(4.9 * played, 0, 11)),
      yellow: Math.round(clamp(1.7 * played, 0, 6)),
      red: 0,
    },
  };
}

/* ---------------------------------------------------------------- mapping ---- */

function statusOf(server: ServerMatch): LiveStatus {
  const status = String(server.status ?? '').toUpperCase();
  if (status === 'FINISHED') return 'finished';
  if (status === 'LIVE' || server.isLive) return 'live';
  return 'scheduled';
}

function minuteOf(server: ServerMatch): number {
  const raw = String(server.currentMinute ?? '').replace(/[^\d]/g, '');
  const value = Number(raw);
  if (Number.isFinite(value) && value > 0) return clamp(value, 1, 90);
  const status = String(server.liveStatus ?? '').toUpperCase();
  if (status.includes('HT') || status.includes('HALF')) return 45;
  return 0;
}

const EVENT_KINDS: Record<string, MatchEvent['kind']> = {
  goal: 'goal',
  yellow: 'yellow',
  red: 'red',
  corner: 'corner',
  kickoff: 'kickoff',
  halftime: 'halftime',
  fulltime: 'fulltime',
};

/**
 * Turns provider 1's fixture into the terminal model. Provider 1 wins every field it actually
 * sends; provider 2's model fills the rest; `filled` records what had to be completed so the UI can
 * say so instead of pretending everything came from one source.
 */
export function fromServerMatch(
  server: ServerMatch,
  index: number,
  previous: Match | undefined,
  now = Date.now(),
): Match {
  const league = resolveLeague(server);
  const home = resolveTeam(server.homeTeam, league.id, index * 2);
  const away = resolveTeam(server.awayTeam, league.id, index * 2 + 1);

  const status = statusOf(server);
  const minute = status === 'finished' ? 90 : status === 'scheduled' ? 0 : minuteOf(server);
  const startAt = new Date(server.startTime).getTime();
  const startsIn = status === 'scheduled' && Number.isFinite(startAt) ? Math.max(0, (startAt - now) / 60000) : 0;

  const supplied = providerStats(server);
  const suppliedGoals = { home: supplied.home.goals ?? 0, away: supplied.away.goals ?? 0 };
  const modelled = modelStats(home, away, minute, suppliedGoals);

  const pickNumber = (fromProvider?: number, fromModel?: number) =>
    Number.isFinite(fromProvider) ? Number(fromProvider) : Number(fromModel ?? 0);

  const stats = {
    home: {
      goals: suppliedGoals.home,
      corners: pickNumber(supplied.home.corners, modelled.home.corners),
      yellow: pickNumber(supplied.home.yellow, modelled.home.yellow),
      red: pickNumber(supplied.home.red, modelled.home.red),
      shots: pickNumber(supplied.home.shots, modelled.home.shots),
      onTarget: pickNumber(supplied.home.onTarget, modelled.home.onTarget),
      possession: pickNumber(supplied.home.possession, modelled.home.possession),
      xg: pickNumber(supplied.home.xg, modelled.home.xg),
    },
    away: {
      goals: suppliedGoals.away,
      corners: pickNumber(supplied.away.corners, modelled.away.corners),
      yellow: pickNumber(supplied.away.yellow, modelled.away.yellow),
      red: pickNumber(supplied.away.red, modelled.away.red),
      shots: pickNumber(supplied.away.shots, modelled.away.shots),
      onTarget: pickNumber(supplied.away.onTarget, modelled.away.onTarget),
      possession: pickNumber(supplied.away.possession, modelled.away.possession),
      xg: pickNumber(supplied.away.xg, modelled.away.xg),
    },
  };

  const filled: string[] = [];
  (
    [
      ['gola', supplied.home.goals, supplied.away.goals],
      ['kënde', supplied.home.corners, supplied.away.corners],
      ['kartonë', supplied.home.yellow, supplied.away.yellow],
      ['goditje', supplied.home.shots, supplied.away.shots],
      ['zotërim', supplied.home.possession, supplied.away.possession],
    ] as Array<[string, number | undefined, number | undefined]>
  ).forEach(([label, homeValue, awayValue]) => {
    if (!Number.isFinite(homeValue) || !Number.isFinite(awayValue)) filled.push(label);
  });

  const match: Match = {
    id: String(server.id),
    leagueId: league.id,
    leagueName: league.name,
    country: league.country,
    home,
    away,
    status,
    minute,
    addedTime: 0,
    startsIn,
    stats,
    events: reconcileEvents(server, previous, stats, minute),
    odds: {
      home: 0, draw: 0, away: 0, over25: 0, under25: 0, bttsYes: 0, bttsNo: 0,
      nextHome: 0, nextNone: 0, nextAway: 0,
      cornersLine: 10.5, cornersOver: 0, cornersUnder: 0,
      cardsLine: 4.5, cardsOver: 0, cardsUnder: 0,
    },
    history: previous ? [...previous.history] : [],
    sources: { primary: true, filled },
  };

  return match;
}

/**
 * Provider 1's list endpoint has no timeline, so events are recorded as they are observed: when a
 * counter grows between two reads, the goal/card/corner happened in that window and goes in at the
 * current minute. Nothing is invented for history before the app started watching.
 */
function reconcileEvents(
  server: ServerMatch,
  previous: Match | undefined,
  stats: Match['stats'],
  minute: number,
): MatchEvent[] {
  const events = previous ? [...previous.events] : [];
  if (!previous || minute <= 0) return events;

  const scorers = Array.isArray(server.score?.scorers) ? [...(server.score?.scorers ?? [])] : [];
  const push = (kind: MatchEvent['kind'], side: 'home' | 'away', player?: string, detail?: string) =>
    events.push({
      id: `${server.id}-${kind}-${minute}-${events.length}`,
      minute,
      kind,
      side,
      player,
      detail,
    });

  (['home', 'away'] as const).forEach((side) => {
    const teamName = side === 'home' ? server.homeTeam : server.awayTeam;
    const goalDelta = stats[side].goals - previous.stats[side].goals;
    for (let i = 0; i < goalDelta; i += 1) {
      const player = scorers.pop() ?? teamName;
      push('goal', side, player);
    }

    const cornerDelta = stats[side].corners - previous.stats[side].corners;
    for (let i = 0; i < Math.min(cornerDelta, 6); i += 1) push('corner', side, teamName);

    const yellowDelta = stats[side].yellow - previous.stats[side].yellow;
    for (let i = 0; i < Math.min(yellowDelta, 4); i += 1) push('yellow', side, teamName);

    const redDelta = stats[side].red - previous.stats[side].red;
    for (let i = 0; i < Math.min(redDelta, 2); i += 1) push('red', side, teamName);
  });

  return events.slice(-40);
}

/**
 * Provider 1 first, provider 2 for every hole: a price provider 1 did not send (or suspended) is
 * taken from provider 2, and provider 2's model supplies a line when no line was sent at all.
 */
export function mergeOdds(
  server: ServerMatch,
  modelOdds: OddsBook,
  secondary?: ExtractedOdds,
): { odds: OddsBook; filledMarkets: string[]; filledIds: string[] } {
  const sent = extractOdds(server);
  const filledMarkets: string[] = [];
  const filledIds: string[] = [];
  /**
   * Priority per field: the primary provider's own quote, then the second provider's quote, then the
   * model. Only the last step is marked, so a "model" badge never hides a real price behind it.
   */
  const take = (
    primaryValue: number | undefined,
    secondaryValue: number | undefined,
    modelValue: number,
    label: string,
    id: string,
  ) => {
    if (Number.isFinite(primaryValue) && Number(primaryValue) > 0) return Number(primaryValue);
    if (Number.isFinite(secondaryValue) && Number(secondaryValue) > 0) return Number(secondaryValue);
    filledMarkets.push(label);
    filledIds.push(id);
    return modelValue;
  };

  const second = secondary ?? {};
  const cornersLine = Number.isFinite(sent.cornersLine)
    ? Number(sent.cornersLine)
    : Number.isFinite(second.cornersLine)
      ? Number(second.cornersLine)
      : modelOdds.cornersLine;
  const cardsLine = Number.isFinite(sent.cardsLine)
    ? Number(sent.cardsLine)
    : Number.isFinite(second.cardsLine)
      ? Number(second.cardsLine)
      : modelOdds.cardsLine;

  const odds: OddsBook = {
    home: take(sent.home, second.home, modelOdds.home, '1', 'home'),
    draw: take(sent.draw, second.draw, modelOdds.draw, 'X', 'draw'),
    away: take(sent.away, second.away, modelOdds.away, '2', 'away'),
    over25: take(sent.over25, second.over25, modelOdds.over25, 'Mbi 2.5', 'over25'),
    under25: take(sent.under25, second.under25, modelOdds.under25, 'Nën 2.5', 'under25'),
    bttsYes: take(sent.bttsYes, second.bttsYes, modelOdds.bttsYes, 'GG', 'bttsYes'),
    bttsNo: take(sent.bttsNo, second.bttsNo, modelOdds.bttsNo, 'NG', 'bttsNo'),
    nextHome: modelOdds.nextHome,
    nextNone: modelOdds.nextNone,
    nextAway: modelOdds.nextAway,
    cornersLine,
    cornersOver: take(sent.cornersOver, second.cornersOver, modelOdds.cornersOver, 'Kënde +', 'cornersOver'),
    cornersUnder: take(sent.cornersUnder, second.cornersUnder, modelOdds.cornersUnder, 'Kënde −', 'cornersUnder'),
    cardsLine,
    cardsOver: take(sent.cardsOver, second.cardsOver, modelOdds.cardsOver, 'Kartonë +', 'cardsOver'),
    cardsUnder: take(sent.cardsUnder, second.cardsUnder, modelOdds.cardsUnder, 'Kartonë −', 'cardsUnder'),
  };

  return { odds, filledMarkets: Array.from(new Set(filledMarkets)), filledIds: Array.from(new Set(filledIds)) };
}

/** Stable key for "the same fixture" across two providers: home and away names, accent-free. */
export const fixtureKey = (home: string, away: string) => `${normalize(home)}|${normalize(away)}`;

/** Appends this tick's 1X2 price to the movement chart, keeping the series short. */
export function pushHistory(match: Match): Match {
  const point = {
    minute: Math.round(match.minute),
    home: match.odds.home,
    draw: match.odds.draw,
    away: match.odds.away,
    over25: match.odds.over25,
    bttsYes: match.odds.bttsYes,
    cornersOver: match.odds.cornersOver,
    cardsOver: match.odds.cardsOver,
  };
  const last = match.history[match.history.length - 1];
  const sameMinute = last && last.minute === point.minute;
  const history = sameMinute ? [...match.history.slice(0, -1), point] : [...match.history, point];
  return { ...match, history: history.slice(-30) };
}
