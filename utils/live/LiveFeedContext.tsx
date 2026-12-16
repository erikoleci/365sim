import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { feedAdapter } from './provider';
import type { FeedState, Match } from './types';

const TICK_MS = 1500;

interface PriceTick {
  direction: 'up' | 'down';
  at: number;
}

interface LiveFeedValue {
  state: FeedState;
  matches: Match[];
  paused: boolean;
  setPaused: (paused: boolean) => void;
  refresh: () => void;
  tickOf: (matchId: string, market: string) => 'up' | 'down' | undefined;
  providerLabel: string;
}

const LiveFeedContext = createContext<LiveFeedValue | null>(null);

const ODDS_KEYS = [
  'home', 'draw', 'away', 'over25', 'under25', 'bttsYes', 'bttsNo',
  'nextHome', 'nextNone', 'nextAway', 'cornersOver', 'cornersUnder', 'cardsOver', 'cardsUnder',
] as const;

/**
 * One 1.5s clock for the whole terminal: advances the feed and remembers which prices moved, so
 * every odds cell flashes on its own without owning a timer.
 */
export function LiveFeedProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<FeedState>(() => feedAdapter.initial());
  const [paused, setPaused] = useState(false);
  const [ticks, setTicks] = useState<Record<string, PriceTick>>({});
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const registerTicks = useCallback((next: FeedState, previous: FeedState) => {
    const changes: Record<string, PriceTick> = {};
    const now = Date.now();
    next.matches.forEach((match) => {
      const before = previous.matches.find((item) => item.id === match.id);
      if (!before) return;
      ODDS_KEYS.forEach((key) => {
        const from = before.odds[key];
        const to = match.odds[key];
        if (!from || !to || from === to) return;
        if (Math.abs(to - from) / from < 0.006) return;
        changes[`${match.id}:${key}`] = { direction: to > from ? 'up' : 'down', at: now };
      });
    });
    if (Object.keys(changes).length > 0) setTicks((current) => ({ ...current, ...changes }));
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (pausedRef.current) return;
      setState((previous) => {
        const next = feedAdapter.advance(previous);
        registerTicks(next, previous);
        return next;
      });
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [registerTicks]);

  const refresh = useCallback(() => {
    setState((previous) => {
      const next = feedAdapter.advance(previous);
      registerTicks(next, previous);
      return next;
    });
  }, [registerTicks]);

  const tickOf = useCallback(
    (matchId: string, market: string) => {
      const entry = ticks[`${matchId}:${market}`];
      if (!entry) return undefined;
      if (Date.now() - entry.at > 1400) return undefined;
      return entry.direction;
    },
    [ticks],
  );

  const value = useMemo<LiveFeedValue>(
    () => ({
      state,
      matches: state.matches,
      paused,
      setPaused,
      refresh,
      tickOf,
      providerLabel: feedAdapter.label,
    }),
    [state, paused, refresh, tickOf],
  );

  return <LiveFeedContext.Provider value={value}>{children}</LiveFeedContext.Provider>;
}

export function useLiveFeed(): LiveFeedValue {
  const ctx = useContext(LiveFeedContext);
  if (!ctx) throw new Error('useLiveFeed duhet të përdoret brenda LiveFeedProvider');
  return ctx;
}

export function useLiveMatch(matchId: string | null) {
  const { matches } = useLiveFeed();
  return useMemo(
    () => (matchId ? matches.find((match) => match.id === matchId) ?? null : null),
    [matches, matchId],
  );
}
