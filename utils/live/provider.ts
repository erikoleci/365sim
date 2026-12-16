import { advanceFeed, buildOdds, createInitialFeed } from './engine';
import { fromServerMatch, mergeOdds, pushHistory } from './sources';
import type { FeedState, Match } from './types';
import type { Match as ServerMatch } from '../../types';

/** How often provider 1 (the fixture list this app already runs on) is read. */
const PRIMARY_POLL_MS = 6000;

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

/** Provider 1: the fixtures and prices the app already serves (GET /api/matches). */
async function fetchPrimary(): Promise<ServerMatch[]> {
  const response = await fetch('/api/matches', {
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

function createCombinedAdapter(): FeedAdapter {
  let snapshot = createInitialFeed();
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
    label: '365sim + model plotësues',
    initial: () => snapshot,
    primaryState: () => primaryState,
    advance: (state) => {
      const now = Date.now();
      if (!inFlight && now - lastFetch > PRIMARY_POLL_MS) {
        lastFetch = now;
        void pull();
      }

      if (primary.length > 0) {
        // Provider 1 answered: its fixtures are the board, completed by the model.
        const matches = compose(primary, state.matches, now);
        snapshot = { matches, tick: state.tick + 1, updatedAt: now };
        return snapshot;
      }

      // Provider 1 has nothing (cold start, outage, signed-out): provider 2 carries the board alone
      // rather than showing an empty page.
      const next = advanceFeed(state.tick === 0 ? createInitialFeed(now) : state, now);
      snapshot = next;
      return snapshot;
    },
  };
}

export const feedAdapter: FeedAdapter = createCombinedAdapter();
