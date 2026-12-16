import { CARD_REASONS, LEAGUES, PLAYER_NAMES, TEAMS_BY_LEAGUE } from './data';
import type {
  FeedState,
  Match,
  MatchEvent,
  MatchStatus,
  OddsBook,
  OddsPoint,
  Side,
  SideStats,
  Team,
} from './types';

const MATCH_MINUTES = 90;
const TICK_MINUTES = 0.4;
const MARGIN = 0.945;

const FACTORIALS = Array.from({ length: 12 }, (_, i) => {
  let acc = 1;
  for (let k = 2; k <= i; k += 1) acc *= k;
  return acc;
});

export function createRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const randomOf = <T,>(rng: () => number, list: T[]): T => list[Math.floor(rng() * list.length)];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const poisson = (k: number, lambda: number) =>
  (Math.exp(-lambda) * lambda ** k) / FACTORIALS[Math.min(k, FACTORIALS.length - 1)];

function emptyStats(): SideStats {
  return {
    goals: 0,
    corners: 0,
    yellow: 0,
    red: 0,
    shots: 0,
    onTarget: 0,
    possession: 50,
    xg: 0,
  };
}

export function baseLambdas(home: Team, away: Team) {
  const homeAttack = home.attack / 1.15;
  const awayAttack = away.attack / 1.15;
  const homeDefense = home.defense / 1.02;
  const awayDefense = away.defense / 1.02;
  const homeLambda = 1.38 * homeAttack * awayDefense;
  const awayLambda = 1.12 * awayAttack * homeDefense;
  return {
    home: clamp(homeLambda, 0.28, 2.9),
    away: clamp(awayLambda, 0.24, 2.7),
  };
}

interface Probabilities {
  home: number;
  draw: number;
  away: number;
  over25: number;
  under25: number;
  bttsYes: number;
  bttsNo: number;
  nextHome: number;
  nextNone: number;
  nextAway: number;
  remainingHome: number;
  remainingAway: number;
}

export function matchProbabilities(match: Match): Probabilities {
  const { home, away } = baseLambdas(match.home, match.away);
  const played = clamp(match.minute, 0, MATCH_MINUTES);
  const remaining = match.status === 'finished' ? 0 : (MATCH_MINUTES - played) / MATCH_MINUTES;
  const lateBoost = played > 70 ? 1.08 : 1;
  const remHome = home * remaining * lateBoost;
  const remAway = away * remaining * lateBoost;

  const h = match.stats.home.goals;
  const a = match.stats.away.goals;

  let pHome = 0;
  let pDraw = 0;
  let pAway = 0;
  let over = 0;
  let btts = 0;

  for (let i = 0; i < 9; i += 1) {
    const pi = poisson(i, remHome);
    for (let j = 0; j < 9; j += 1) {
      const pj = poisson(j, remAway);
      const p = pi * pj;
      const finalHome = h + i;
      const finalAway = a + j;
      if (finalHome > finalAway) pHome += p;
      else if (finalHome === finalAway) pDraw += p;
      else pAway += p;
      if (finalHome + finalAway > 2.5) over += p;
      if (finalHome > 0 && finalAway > 0) btts += p;
    }
  }

  const totalShare = remHome + remAway;
  const noMore = Math.exp(-totalShare);
  const nextHome = totalShare > 0 ? (1 - noMore) * (remHome / totalShare) : 0;
  const nextAway = totalShare > 0 ? (1 - noMore) * (remAway / totalShare) : 0;

  return {
    home: pHome,
    draw: pDraw,
    away: pAway,
    over25: over,
    under25: 1 - over,
    bttsYes: btts,
    bttsNo: 1 - btts,
    nextHome,
    nextNone: noMore,
    nextAway,
    remainingHome: remHome,
    remainingAway: remAway,
  };
}

const price = (probability: number, drift = 1) => {
  const safe = clamp(probability, 0.004, 0.995);
  return clamp(Number(((MARGIN / safe) * drift).toFixed(2)), 1.02, 42);
};

export function buildOdds(match: Match, noise = 0): OddsBook {
  const p = matchProbabilities(match);
  const jitter = () => 1 + (noise - 0.5) * 0.035;
  const live = match.status === 'live' || match.status === 'halftime';

  const totalCorners = match.stats.home.corners + match.stats.away.corners;
  const expectedCorners = 10.6 * (1 - clamp(match.minute, 0, 90) / 110) + totalCorners;
  const cornersLine = Math.round(expectedCorners) + 0.5;
  const cornersOverP = clamp(0.5 + (expectedCorners - cornersLine) * 0.14, 0.12, 0.9);

  const totalCards = match.stats.home.yellow + match.stats.away.yellow + 2 * (match.stats.home.red + match.stats.away.red);
  const expectedCards = 4.2 * (1 - clamp(match.minute, 0, 90) / 130) + totalCards;
  const cardsLine = Math.round(expectedCards) + 0.5;
  const cardsOverP = clamp(0.5 + (expectedCards - cardsLine) * 0.16, 0.12, 0.9);

  const closed = match.status === 'finished';

  return {
    home: closed ? 0 : price(p.home, jitter()),
    draw: closed ? 0 : price(p.draw, jitter()),
    away: closed ? 0 : price(p.away, jitter()),
    over25: closed ? 0 : price(p.over25, jitter()),
    under25: closed ? 0 : price(p.under25, jitter()),
    bttsYes: closed ? 0 : price(p.bttsYes, jitter()),
    bttsNo: closed ? 0 : price(p.bttsNo, jitter()),
    nextHome: closed || !live ? 0 : price(p.nextHome, jitter()),
    nextNone: closed || !live ? 0 : price(p.nextNone, jitter()),
    nextAway: closed || !live ? 0 : price(p.nextAway, jitter()),
    cornersLine,
    cornersOver: closed ? 0 : price(cornersOverP, jitter()),
    cornersUnder: closed ? 0 : price(1 - cornersOverP, jitter()),
    cardsLine,
    cardsOver: closed ? 0 : price(cardsOverP, jitter()),
    cardsUnder: closed ? 0 : price(1 - cardsOverP, jitter()),
  };
}

function makeEvent(minute: number, kind: MatchEvent['kind'], side: Side | 'none', player?: string, detail?: string): MatchEvent {
  return {
    id: `${kind}-${minute}-${Math.round(Math.random() * 1e6)}`,
    minute,
    kind,
    side,
    player,
    detail,
  };
}

function rollEvents(match: Match, rng: () => number, minute: number) {
  const { home: lambdaHome, away: lambdaAway } = baseLambdas(match.home, match.away);
  const pressure = minute > 75 ? 1.16 : 1;
  const homeScored = rng() < (lambdaHome / MATCH_MINUTES) * pressure;
  const awayScored = rng() < (lambdaAway / MATCH_MINUTES) * pressure;

  if (homeScored) {
    match.stats.home.goals += 1;
    match.stats.home.shots += 1;
    match.stats.home.onTarget += 1;
    match.stats.home.xg += 0.42;
    match.events.push(makeEvent(minute, 'goal', 'home', randomOf(rng, PLAYER_NAMES)));
  }
  if (awayScored) {
    match.stats.away.goals += 1;
    match.stats.away.shots += 1;
    match.stats.away.onTarget += 1;
    match.stats.away.xg += 0.4;
    match.events.push(makeEvent(minute, 'goal', 'away', randomOf(rng, PLAYER_NAMES)));
  }

  const cornerChance = 0.056;
  if (rng() < cornerChance) {
    const side: Side = rng() < 0.56 ? 'home' : 'away';
    match.stats[side].corners += 1;
    const teamName = side === 'home' ? match.home.name : match.away.name;
    match.events.push(makeEvent(minute, 'corner', side, teamName));
  }

  const cardChance = 0.023;
  if (rng() < cardChance) {
    const side: Side = rng() < 0.52 ? 'home' : 'away';
    const hasRed = match.stats[side].red > 0;
    const isRed = !hasRed && rng() < 0.045;
    if (isRed) {
      match.stats[side].red += 1;
      match.events.push(makeEvent(minute, 'red', side, randomOf(rng, PLAYER_NAMES), randomOf(rng, CARD_REASONS)));
    } else {
      match.stats[side].yellow += 1;
      match.events.push(makeEvent(minute, 'yellow', side, randomOf(rng, PLAYER_NAMES), randomOf(rng, CARD_REASONS)));
    }
    if (rng() < 0.4) {
      const teamName = side === 'home' ? match.home.name : match.away.name;
      match.events.push(makeEvent(minute, 'corner', side, teamName));
    }
  }

  if (rng() < 0.36) {
    const side: Side = rng() < 0.55 ? 'home' : 'away';
    match.stats[side].shots += 1;
    if (rng() < 0.38) match.stats[side].onTarget += 1;
    match.stats[side].xg += Number((rng() * 0.14).toFixed(2));
  }
}

function refreshPossession(match: Match, rng: () => number) {
  const strengthDiff = match.home.attack - match.away.attack;
  const target = clamp(50 + strengthDiff * 26, 32, 68);
  const current = match.stats.home.possession;
  const next = clamp(current + (target - current) * 0.06 + (rng() - 0.5) * 1.6, 28, 72);
  match.stats.home.possession = Number(next.toFixed(0));
  match.stats.away.possession = 100 - match.stats.home.possession;
}

interface FixtureOptions {
  leagueId: string;
  home: Team;
  away: Team;
  status: MatchStatus;
  startMinute: number;
  startsIn: number;
  seed: number;
  withHistory?: boolean;
}

function createFixture({ leagueId, home, away, status, startMinute, startsIn, seed }: FixtureOptions): Match {
  const rng = createRng(seed);
  const match: Match = {
    id: `${leagueId}-${home.id}-${away.id}`,
    leagueId,
    home,
    away,
    status: 'scheduled',
    minute: 0,
    addedTime: 0,
    startsIn,
    stats: { home: emptyStats(), away: emptyStats() },
    events: [],
    odds: {
      home: 0, draw: 0, away: 0, over25: 0, under25: 0,
      bttsYes: 0, bttsNo: 0, nextHome: 0, nextNone: 0, nextAway: 0,
      cornersLine: 10.5, cornersOver: 0, cornersUnder: 0,
      cardsLine: 4.5, cardsOver: 0, cardsUnder: 0,
    },
    history: [],
  };

  match.stats.home.possession = clamp(50 + (home.attack - away.attack) * 26, 34, 66);
  match.stats.away.possession = 100 - match.stats.home.possession;

  if (startMinute > 0) {
    match.status = 'live';
    match.events.push({ ...makeEvent(0, 'kickoff', 'none'), id: `${match.id}-kickoff` });
    match.history.push({ minute: 0, ...oddsTriple(match, 0.5) });
    for (let minute = 1; minute <= startMinute; minute += 1) {
      rollEvents(match, rng, minute);
      refreshPossession(match, rng);
      match.minute = minute;
      if (minute % 5 === 0) match.history.push({ minute, ...oddsTriple(match, rng()) });
      if (minute === 45) match.events.push(makeEvent(45, 'halftime', 'none', undefined, 'Pushim'));
    }
    match.minute = startMinute;
    if (status === 'halftime') {
      match.status = 'halftime';
      match.addedTime = 2;
    } else if (startMinute >= MATCH_MINUTES) {
      match.status = 'finished';
      match.minute = MATCH_MINUTES;
      match.addedTime = 3;
      match.events.push(makeEvent(90, 'fulltime', 'none', undefined, 'Ndeshja përfundoi'));
    }
  }

  match.odds = buildOdds(match, rng());
  if (startMinute === 0 && status === 'finished') {
    match.status = 'finished';
    match.minute = 90;
  }
  return match;
}

function oddsTriple(match: Match, noise: number): Omit<OddsPoint, 'minute'> {
  const odds = buildOdds(match, noise);
  return {
    home: odds.home,
    draw: odds.draw,
    away: odds.away,
    over25: odds.over25,
    bttsYes: odds.bttsYes,
    cornersOver: odds.cornersOver,
    cardsOver: odds.cardsOver,
  };
}

export function createInitialFeed(now = Date.now()): FeedState {
  const matches: Match[] = [];
  const baseSeed = hash(`feed-${Math.floor(now / 1000)}`);

  LEAGUES.forEach((league, leagueIndex) => {
    const teams = [...TEAMS_BY_LEAGUE[league.id]];
    const rng = createRng(baseSeed + leagueIndex * 977);

    for (let slot = 0; slot < 4; slot += 1) {
      const homeIdx = (slot * 2) % teams.length;
      const awayIdx = (slot * 2 + 1 + (leagueIndex % 3)) % teams.length;
      const home = teams[homeIdx];
      const away = teams[awayIdx === homeIdx ? (awayIdx + 3) % teams.length : awayIdx];
      const seed = baseSeed + leagueIndex * 131 + slot * 17;

      const minutePlan = [8 + Math.floor(rng() * 55), 20 + Math.floor(rng() * 45), 62 + Math.floor(rng() * 24)];
      const liveMinute = minutePlan[slot] ?? 30;

      if (slot < 2) {
        matches.push(
          createFixture({
            leagueId: league.id,
            home,
            away,
            status: 'live',
            startMinute: liveMinute,
            startsIn: 0,
            seed,
          }),
        );
      } else if (slot === 2) {
        matches.push(
          createFixture({
            leagueId: league.id,
            home,
            away,
            status: 'scheduled',
            startMinute: 0,
            startsIn: Math.round(1 + rng() * 16),
            seed,
          }),
        );
      } else {
        matches.push(
          createFixture({
            leagueId: league.id,
            home,
            away,
            status: 'finished',
            startMinute: MATCH_MINUTES,
            startsIn: 0,
            seed,
          }),
        );
      }
    }
  });

  return { matches, tick: 0, updatedAt: now };
}

function eventNoise(rng: () => number) {
  return rng();
}

export function advanceFeed(state: FeedState, now = Date.now()): FeedState {
  const tick = state.tick + 1;
  const matches = state.matches.map((previous) => {
    const match: Match = {
      ...previous,
      stats: {
        home: { ...previous.stats.home },
        away: { ...previous.stats.away },
      },
      events: [...previous.events],
      history: [...previous.history],
    };
    const rng = createRng(hash(`${match.id}-${tick}`));

    if (match.status === 'scheduled') {
      match.startsIn = Math.max(0, match.startsIn - TICK_MINUTES * 0.75);
      if (match.startsIn === 0) {
        match.status = 'live';
        match.minute = 1;
        match.events.push({ ...makeEvent(0, 'kickoff', 'none'), id: `${match.id}-kickoff` });
        match.history.push({ minute: 0, ...oddsTriple(match, rng()) });
      }
    } else if (match.status === 'live' || match.status === 'halftime') {
      if (match.status === 'halftime') {
        match.addedTime = Math.max(0, match.addedTime - TICK_MINUTES * 2);
        if (match.addedTime === 0) {
          match.status = 'live';
          match.minute = 46;
        }
      } else {
        const nextMinute = match.minute + TICK_MINUTES;
        const halfEnd = match.minute < 45 && nextMinute >= 45;
        match.minute = nextMinute;
        const wholeMinute = Math.floor(nextMinute);
        if (wholeMinute !== Math.floor(previous.minute) && wholeMinute <= MATCH_MINUTES) {
          rollEvents(match, rng, wholeMinute);
          refreshPossession(match, rng);
          if (wholeMinute % 5 === 0) match.history.push({ minute: wholeMinute, ...oddsTriple(match, rng()) });
        }
        if (halfEnd && match.minute >= 45) {
          match.status = 'halftime';
          match.minute = 45;
          match.addedTime = 2;
          match.events.push(makeEvent(45, 'halftime', 'none', undefined, 'Pushim'));
        } else if (match.minute >= MATCH_MINUTES) {
          match.status = 'finished';
          match.minute = MATCH_MINUTES;
          match.addedTime = 3;
          match.events.push(makeEvent(90, 'fulltime', 'none', undefined, 'Ndeshja përfundoi'));
        }
      }
    }

    match.odds = buildOdds(match, eventNoise(rng));
    if (match.history.length > 26) match.history = match.history.slice(-26);
    return match;
  });

  return { matches, tick, updatedAt: now };
}

export function leagueOf(match: Match) {
  return LEAGUES.find((league) => league.id === match.leagueId) ?? LEAGUES[0];
}
