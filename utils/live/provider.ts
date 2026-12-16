import { advanceFeed, buildOdds, createInitialFeed } from './engine';
import { LEAGUE_BY_ID, LEAGUES } from './data';
import { fromServerMatch, extractOdds, fixtureKey, mergeOdds, pushHistory } from './sources';
import { CHAIN_SUMMARY, PRIMARY_ENDPOINT, SECONDARY_FEED_URL } from './chain';
import type { FeedState, Match } from './types';
import type { Match as ServerMatch } from '../../types';

/** How often the primary provider is read. */
const PRIMARY_POLL_MS = 6000;
/** The model's own clock steps slower than the UI tick, so its fixtures last instead of flickering. */
const MODEL_STEP_MS = 4000;

export interface FeedAdapter {
  id: string;
  label: string;
  initial: () => FeedState;
  advance: (state: FeedState) => FeedState;
  /** 'ok' = the primary provider answered; 'error' = later steps are carrying the board. */
  primaryState: () => 'unknown' | 'ok' | 'error';
  /** Whether the second provider (1-3plus.org) is actually connected. */
  secondaryState: () => 'off' | 'unknown' | 'ok' | 'error';
}

const token = () => {
  try {
    return localStorage.getItem('betsim_token');
  } catch {
    return null;
  }
};

const authHeaders = (): Record<string, string> => {
  const value = token();
  return value ? { Authorization: `Bearer ${value}` } : {};
};

const readFeed = async (url: string): Promise<ServerMatch[]> => {
  const response = await fetch(url, { headers: { Accept: 'application/json', ...authHeaders() } });
  if (!response.ok) throw new Error(`Feed ${response.status}`);
  const payload = (await response.json()) as { matches?: ServerMatch[] } | ServerMatch[];
  const matches = Array.isArray(payload) ? payload : payload.matches;
  if (!Array.isArray(matches)) throw new Error('Feed shape');
  return matches;
};

/** Step 1: LondonPro365, the fixture board this app already runs on. */
const fetchPrimary = () => readFeed(PRIMARY_ENDPOINT);

/** Step 2: 1-3plus.org, when a contracted board endpoint is configured. */
const fetchSecondary = () => readFeed(SECONDARY_FEED_URL);

/** The competition a provider fixture is filed under (same rules as `resolveLeague`). */
function leagueIdOf(server: ServerMatch): string {
  const known = LEAGUES.find((league) => league.name.toLowerCase() === String(server.league ?? '').toLowerCase());
  if (known) return known.id;
  return `other-${String(server.league ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

interface Step {
  server: ServerMatch;
  secondary?: ReturnType<typeof extractOdds>;
}

/**
 * Builds the board. Per field the order is: LondonPro365 → 1-3plus.org → 1xBet/365Scores (already
 * merged into the primary payload server-side) → local model. Only a field every real source left
 * empty is produced by the model, and it is recorded in `sources.filledIds` so the cell can say so.
 */
function compose(steps: Step[], previous: Match[], now: number): Match[] {
  return steps.map(({ server, secondary }, index) => {
    const base = fromServerMatch(server, index, previous.find((item) => item.id === String(server.id)), now);
    const modelOdds = buildOdds(base);
    const { odds, filledMarkets, filledIds } = mergeOdds(server, modelOdds, secondary);
    const filled = Array.from(new Set([...(base.sources?.filled ?? []), ...filledMarkets]));
    return pushHistory({ ...base, odds, sources: { primary: true, filled, filledIds } });
  });
}

/**
 * Competitions the primary provider did not send: taken from 1-3plus.org when it answers, otherwise
 * from the model so a championship is never silently dropped from the board.
 */
function extraLeagues(
  secondary: ServerMatch[],
  primaryLeagueIds: Set<string>,
  modelBoard: FeedState,
  previous: Match[],
  now: number,
): Match[] {
  const real = secondary
    .filter((server) => !primaryLeagueIds.has(leagueIdOf(server)))
    .map((server, index) => {
      const base = fromServerMatch(server, 900 + index, undefined, now);
      const modelOdds = buildOdds(base);
      const { odds, filledMarkets, filledIds } = mergeOdds({ ...server, markets: server.markets ?? [] }, modelOdds);
      return pushHistory({
        ...base,
        odds,
        leagueName: base.leagueName ?? server.league ?? undefined,
        sources: { primary: false, filled: filledMarkets, filledIds },
      });
    });

  if (real.length > 0) return real;

  return modelBoard.matches
    .filter((match) => !primaryLeagueIds.has(match.leagueId))
    .map((match) => ({
      ...match,
      leagueName: match.leagueName ?? LEAGUE_BY_ID[match.leagueId]?.name ?? match.leagueId,
      country: match.country ?? LEAGUE_BY_ID[match.leagueId]?.country ?? '',
      sources: { primary: false, filled: ['ligë e plotësuar nga modeli'] },
    }));
}

/** A model fixture that has all finished is replaced, so every competition keeps a live card. */
function refreshIfDrained(board: FeedState, now: number): FeedState {
  const inPlay = board.matches.filter((match) => match.status === 'live' || match.status === 'halftime').length;
  return inPlay >= LEAGUES.length ? board : createInitialFeed(now);
}

function createCombinedAdapter(): FeedAdapter {
  let snapshot = createInitialFeed();
  let modelBoard = createInitialFeed();
  let modelAdvancedAt = Date.now();
  let primary: ServerMatch[] = [];
  let secondary: ServerMatch[] = [];
  let primaryState: 'unknown' | 'ok' | 'error' = 'unknown';
  let secondaryState: 'off' | 'unknown' | 'ok' | 'error' = SECONDARY_FEED_URL ? 'unknown' : 'off';
  let lastFetch = 0;
  let inFlight = false;

  const pull = async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      const matches = await fetchPrimary();
      if (matches.length === 0) throw new Error('Primary feed empty');
      primary = matches;
      primaryState = 'ok';
    } catch {
      primaryState = 'error';
    } finally {
      inFlight = false;
    }

    if (!SECONDARY_FEED_URL) return;
    try {
      const matches = await fetchSecondary();
      secondary = matches;
      secondaryState = 'ok';
    } catch {
      secondary = [];
      secondaryState = 'error';
    }
  };

  void pull();
  lastFetch = Date.now();

  return {
    id: 'london365+3plus+xbet+scores+model',
    label: CHAIN_SUMMARY,
    initial: () => snapshot,
    primaryState: () => primaryState,
    secondaryState: () => secondaryState,
    advance: (state) => {
      const now = Date.now();
      if (!inFlight && now - lastFetch > PRIMARY_POLL_MS) {
        lastFetch = now;
        void pull();
      }

      if (now - modelAdvancedAt >= MODEL_STEP_MS) {
        modelAdvancedAt = now;
        modelBoard = refreshIfDrained(advanceFeed(modelBoard, now), now);
      }

      if (primary.length > 0) {
        // 1-3plus.org fills the fields LondonPro365 left empty, matched fixture by fixture.
        const secondaryByFixture = new Map<string, ReturnType<typeof extractOdds>>();
        secondary.forEach((server) => {
          secondaryByFixture.set(fixtureKey(server.homeTeam, server.awayTeam), extractOdds(server));
        });

        const steps: Step[] = primary.map((server) => ({
          server,
          secondary: secondaryByFixture.get(fixtureKey(server.homeTeam, server.awayTeam)),
        }));

        const primaryLeagueIds = new Set(primary.map(leagueIdOf));
        const covered = compose(steps, state.matches, now);
        const extra = extraLeagues(secondary, primaryLeagueIds, modelBoard, state.matches, now);
        snapshot = { matches: [...covered, ...extra], tick: state.tick + 1, updatedAt: now };
        return snapshot;
      }

      // The primary provider has nothing (cold start, outage, signed-out): later steps carry the
      // board rather than showing an empty page.
      snapshot = { matches: modelBoard.matches, tick: state.tick + 1, updatedAt: now };
      return snapshot;
    },
  };
}

export const feedAdapter: FeedAdapter = createCombinedAdapter();
