import { advanceFeed, buildOdds, createInitialFeed } from './engine';
import { LEAGUE_BY_ID, LEAGUES } from './data';
import { fromServerMatch, mergeOdds, pushHistory } from './sources';
import { CHAIN_SUMMARY, DIRECT_FEED_URL, PRIMARY_ENDPOINT } from './chain';
import type { FeedState, Match } from './types';
import type { Match as ServerMatch } from '../../types';

/** How often provider 1 (the fixture list this app already runs on) is read. */
const PRIMARY_POLL_MS = 6000;
/** Provider 2's own match clock steps slower than the UI tick, so its fixtures last, not flicker. */
const MODEL_STEP_MS = 4000;

export interface FeedAdapter {
  id: string;
  label: string;
  initial: () => FeedState;
  advance: (state: FeedState) => FeedState;
  /** 'ok' = provider 1 answered; 'error' = it failed and provider 2 is carrying the board. */
  primaryState: () => 'unknown' | 'ok' | 'error';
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

/** Provider 1: the 1-3+ board the app already serves (GET /api/matches, merged server-side). */
async function fetchPrimary(): Promise<ServerMatch[]> {
  const url = DIRECT_FEED_URL || PRIMARY_ENDPOINT;
  const response = await fetch(url, {
    headers: { Accept: 'application/json', ...authHeaders() },
  });
  if (!response.ok) throw new Error(`Primary feed ${response.status}`);
  const payload = (await response.json()) as { matches?: ServerMatch[] } | ServerMatch[];
  const matches = Array.isArray(payload) ? payload : payload.matches;
  if (!Array.isArray(matches)) throw new Error('Primary feed shape');
  return matches;
}

/**
 * Provider 1 wins every field it sends. Provider 2 (the local model) only fills what is missing:
 * a market provider 1 did not quote, a suspended price, a counter it did not report. `filled` on
 * each match records the gaps that had to be completed.
 */
function compose(serverMatches: ServerMatch[], previous: Match[], now: number): Match[] {
  return serverMatches.map((server, index) => {
    const base = fromServerMatch(server, index, previous.find((item) => item.id === String(server.id)), now);
    const modelOdds = buildOdds(base);
    const { odds, filledMarkets } = mergeOdds(server, modelOdds);
    const filled = Array.from(new Set([...(base.sources?.filled ?? []), ...filledMarkets]));
    return pushHistory({ ...base, odds, sources: { primary: true, filled } });
  });
}

/**
 * Competitions provider 1 did not send at all are taken from provider 2: the local model's board is
 * kept running for those leagues only, so a championship missing from the feed still has fixtures
 * (with goals, cards, corners and prices) instead of disappearing from the terminal.
 */
function missingLeaguesMatches(modelBoard: FeedState, primaryLeagueIds: Set<string>): Match[] {
  return modelBoard.matches
    .filter((match) => !primaryLeagueIds.has(match.leagueId))
    .map((match) => ({
      ...match,
      leagueName: match.leagueName ?? LEAGUE_BY_ID[match.leagueId]?.name ?? match.leagueId,
      country: match.country ?? LEAGUE_BY_ID[match.leagueId]?.country ?? '',
      sources: { primary: false, filled: ['ligë e plotësuar nga provideri i dytë'] },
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
  let primaryState: 'unknown' | 'ok' | 'error' = 'unknown';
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
  };

  void pull();
  lastFetch = Date.now();

  return {
    id: 'primary+model',
    label: CHAIN_SUMMARY,
    initial: () => snapshot,
    primaryState: () => primaryState,
    advance: (state) => {
      const now = Date.now();
      if (!inFlight && now - lastFetch > PRIMARY_POLL_MS) {
        lastFetch = now;
        void pull();
      }

      // Provider 2's clock, only stepped every few seconds so its competitions behave like a real card.
      if (now - modelAdvancedAt >= MODEL_STEP_MS) {
        modelAdvancedAt = now;
        modelBoard = refreshIfDrained(advanceFeed(modelBoard, now), now);
      }

      if (primary.length > 0) {
        const primaryLeagueIds = new Set(primary.map((server) => matchLeagueId(server)));
        const covered = compose(primary, state.matches, now);
        const missing = missingLeaguesMatches(modelBoard, primaryLeagueIds);
        snapshot = { matches: [...covered, ...missing], tick: state.tick + 1, updatedAt: now };
        return snapshot;
      }

      // Provider 1 has nothing (cold start, outage, signed-out): provider 2 carries the board alone
      // rather than showing an empty page.
      snapshot = { matches: modelBoard.matches, tick: state.tick + 1, updatedAt: now };
      return snapshot;
    },
  };
}

/** The competition id provider 1's fixture will be filed under (same rules as `resolveLeague`). */
function matchLeagueId(server: ServerMatch): string {
  const known = LEAGUES.find((league) => league.name.toLowerCase() === String(server.league ?? '').toLowerCase());
  if (known) return known.id;
  return `other-${String(server.league ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

export const feedAdapter: FeedAdapter = createCombinedAdapter();
