import React, { useCallback, useEffect, useState } from 'react';
import { LiveFeedProvider } from '../../utils/live/LiveFeedContext';
import LiveMatchDetail from './LiveMatchDetail';
import LiveTerminal from './LiveTerminal';

const BASE = '/terminal';
const MATCH_PREFIX = `${BASE}/ndeshje/`;

const readMatchId = (): string | null => {
  const path = window.location.pathname.replace(/\/+$/, '');
  if (!path.startsWith(MATCH_PREFIX)) return null;
  const id = path.slice(MATCH_PREFIX.length);
  try {
    return id ? decodeURIComponent(id) : null;
  } catch {
    return id || null;
  }
};

/**
 * Standalone entry of the live terminal, reachable at /terminal (and /terminal/ndeshje/<id> for one
 * match) without signing in: it only reads public fixtures and prices.
 */
const LiveTerminalApp: React.FC = () => {
  const [matchId, setMatchId] = useState<string | null>(() => readMatchId());

  useEffect(() => {
    const onPop = () => setMatchId(readMatchId());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const openMatch = useCallback((id: string) => {
    try {
      window.history.pushState(null, '', MATCH_PREFIX + encodeURIComponent(id));
    } catch {
      /* history unavailable */
    }
    setMatchId(id);
    window.scrollTo({ top: 0 });
  }, []);

  const goBack = useCallback(() => {
    try {
      window.history.pushState(null, '', BASE);
    } catch {
      /* history unavailable */
    }
    setMatchId(null);
    window.scrollTo({ top: 0 });
  }, []);

  return (
    <LiveFeedProvider>
      {matchId ? (
        <LiveMatchDetail matchId={matchId} onBack={goBack} onOpenMatch={openMatch} />
      ) : (
        <LiveTerminal onOpenMatch={openMatch} />
      )}
    </LiveFeedProvider>
  );
};

export default LiveTerminalApp;
