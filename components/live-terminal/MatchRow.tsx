import React from 'react';
import type { Match, Side } from '../../utils/live/types';
import { kickoffLabel, minuteLabel, totalCards, totalCorners } from '../../utils/live/format';
import { useLiveFeed } from '../../utils/live/LiveFeedContext';
import { cn } from '../../utils/live/cn';
import MonogramBadge from './MonogramBadge';
import OddsCell from './OddsCell';

const TeamLine: React.FC<{ match: Match; side: Side }> = ({ match, side }) => {
  const team = side === 'home' ? match.home : match.away;
  const stats = match.stats[side];
  const scorers = match.events.filter((event) => event.kind === 'goal' && event.side === side);
  const leading =
    side === 'home'
      ? match.stats.home.goals > match.stats.away.goals
      : match.stats.away.goals > match.stats.home.goals;

  return (
    <div className="flex min-w-0 items-center gap-2">
      <MonogramBadge team={team} />
      <div className="min-w-0">
        <p className={cn('truncate text-xs leading-tight', leading ? 'font-bold text-white' : 'text-brand-text')}>
          {team.name}
        </p>
        <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-brand-textMuted">
          <span className="tabular-nums">K {stats.corners}</span>
          <span className="opacity-40">/</span>
          <span className="flex items-center gap-1 tabular-nums">
            <i className="h-2 w-1.5 rounded-[1px] bg-brand-yellow" />
            {stats.yellow}
            {stats.red > 0 ? (
              <>
                <i className="ml-0.5 h-2 w-1.5 rounded-[1px] bg-red-500" />
                {stats.red}
              </>
            ) : null}
          </span>
          {scorers.length > 0 ? (
            <>
              <span className="opacity-40">/</span>
              <span className="truncate opacity-80">{scorers.map((event) => event.player).join(', ')}</span>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};

interface MatchRowProps {
  match: Match;
  onOpen: (id: string) => void;
}

/**
 * One fixture: minute and score in a fixed left spine, teams in the middle, live prices on the
 * right. The whole row opens the match's full market view.
 */
const MatchRow: React.FC<MatchRowProps> = ({ match, onOpen }) => {
  const { tickOf } = useLiveFeed();
  const isLive = match.status === 'live';
  const isHalftime = match.status === 'halftime';
  const scheduled = match.status === 'scheduled';
  const closed = match.status === 'finished';

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(match.id)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen(match.id);
        }
      }}
      className="grid cursor-pointer grid-cols-[64px_minmax(0,1fr)] items-center gap-3 border-b border-brand-divider/70 px-3 py-2.5 transition-colors last:border-b-0 hover:bg-black/20 focus:bg-black/25 focus:outline-none sm:grid-cols-[72px_minmax(0,1fr)_auto]"
    >
      <div className="flex flex-col items-start gap-1">
        {scheduled ? (
          <>
            <span className="font-mono text-sm font-bold tabular-nums text-brand-textMuted">
              {Math.max(0, Math.floor(match.startsIn)).toString().padStart(2, '0')}
              <span className="text-[10px]">min</span>
            </span>
            <span className="text-[9px] uppercase tracking-wide text-brand-textMuted/80">
              {kickoffLabel(match.startsIn)}
            </span>
          </>
        ) : (
          <>
            <div className="flex items-center gap-1.5">
              {isLive || isHalftime ? <span className="lt-live-dot" /> : null}
              <span
                className={cn(
                  'font-mono text-sm font-bold tabular-nums',
                  isLive ? 'text-brand-accent' : isHalftime ? 'text-brand-yellow' : 'text-brand-textMuted',
                )}
              >
                {minuteLabel(match)}
              </span>
            </div>
            <div className="flex items-center gap-1 font-mono text-lg font-bold tabular-nums leading-none text-white">
              <span className={cn(match.stats.home.goals > match.stats.away.goals && 'text-brand-accent')}>
                {match.stats.home.goals}
              </span>
              <span className="text-xs text-brand-textMuted">:</span>
              <span className={cn(match.stats.away.goals > match.stats.home.goals && 'text-brand-accent')}>
                {match.stats.away.goals}
              </span>
            </div>
          </>
        )}
      </div>

      <div className="grid min-w-0 gap-1.5">
        <TeamLine match={match} side="home" />
        <TeamLine match={match} side="away" />
      </div>

      <div className="col-span-2 grid grid-cols-3 gap-1 sm:col-span-1 sm:w-[214px]">
        <OddsCell label="1" value={match.odds.home} tick={tickOf(match.id, 'home')} closed={closed} />
        <OddsCell label="X" value={match.odds.draw} tick={tickOf(match.id, 'draw')} closed={closed} />
        <OddsCell label="2" value={match.odds.away} tick={tickOf(match.id, 'away')} closed={closed} />
        <OddsCell
          label="O2.5"
          value={match.odds.over25}
          tick={tickOf(match.id, 'over25')}
          closed={closed}
          subdued
        />
        <OddsCell
          label={`K${match.odds.cornersLine.toFixed(0)}`}
          value={match.odds.cornersOver}
          tick={tickOf(match.id, 'cornersOver')}
          closed={closed}
          subdued
        />
        <OddsCell
          label={`C${match.odds.cardsLine.toFixed(0)}`}
          value={match.odds.cardsOver}
          tick={tickOf(match.id, 'cardsOver')}
          closed={closed}
          subdued
        />
      </div>

      <span className="sr-only">
        {match.home.name} {match.stats.home.goals} me {match.stats.away.goals} {match.away.name},{' '}
        {totalCorners(match)} kënde, {totalCards(match)} kartonë
      </span>
    </div>
  );
};

export default MatchRow;
