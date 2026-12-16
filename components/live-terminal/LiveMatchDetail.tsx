import React from 'react';
import { ArrowLeftIcon, CardIcon, CornerIcon, GoalIcon } from './Icons';
import { LEAGUE_BY_ID } from '../../utils/live/data';
import { kickoffLabel, minuteLabel, price, totalCards, totalCorners } from '../../utils/live/format';
import { useLiveFeed, useLiveMatch } from '../../utils/live/LiveFeedContext';
import { buildMarketGroups } from '../../utils/live/markets';
import type { Match } from '../../utils/live/types';
import { cn } from '../../utils/live/cn';
import MarketPanel from './MarketPanel';
import MonogramBadge from './MonogramBadge';
import OddsChart from './OddsChart';
import StatBar from './StatBar';
import TerminalStatusBar from './TerminalStatusBar';
import Timeline from './Timeline';

interface LiveMatchDetailProps {
  matchId: string;
  onBack: () => void;
  onOpenMatch: (id: string) => void;
}

/** One match with every market, the full stat set, its timeline and the price movement. */
const LiveMatchDetail: React.FC<LiveMatchDetailProps> = ({ matchId, onBack, onOpenMatch }) => {
  const match = useLiveMatch(matchId);
  const { matches } = useLiveFeed();
  const groups = React.useMemo(() => (match ? buildMarketGroups(match) : []), [match]);

  const similar = React.useMemo(
    () =>
      match
        ? matches.filter((item) => item.leagueId === match.leagueId && item.id !== match.id).slice(0, 4)
        : [],
    [matches, match],
  );

  if (!match) {
    return (
      <div className="min-h-screen bg-brand-bg pb-16 text-brand-text md:pb-0">
        <TerminalStatusBar />
        <div className="mx-auto flex max-w-[1000px] flex-col items-center gap-3 px-3 py-20 text-center">
          <p className="text-xs text-brand-textMuted">
            Ndeshja nuk u gjet. Mund të jetë larguar nga lista live.
          </p>
          <button
            type="button"
            onClick={onBack}
            className="flex h-7 items-center gap-1 rounded bg-brand-accent px-3 text-[11px] font-bold text-black"
          >
            <ArrowLeftIcon className="h-3.5 w-3.5" /> Kthehu në terminal
          </button>
        </div>
      </div>
    );
  }

  const league = LEAGUE_BY_ID[match.leagueId];
  const live = match.status === 'live' || match.status === 'halftime';

  return (
    <div className="min-h-screen bg-brand-bg pb-16 text-brand-text md:pb-0">
      <div className="border-b border-brand-divider bg-black/20">
        <div className="mx-auto flex max-w-[1180px] items-center gap-3 px-3 py-2">
          <button
            type="button"
            onClick={onBack}
            className="flex h-6 items-center gap-1 rounded border border-brand-divider px-1.5 text-[10px] text-brand-textMuted transition-colors hover:border-brand-accent/50 hover:text-white"
          >
            <ArrowLeftIcon className="h-3 w-3" /> Terminali
          </button>
          <span className="truncate text-[10px] text-brand-textMuted">
            {league?.name} · {league?.country}
          </span>
          <span className="ml-auto flex items-center gap-1.5 rounded border border-brand-divider px-1.5 py-1 text-[9px] uppercase tracking-wide text-brand-textMuted">
            {live ? <span className="lt-live-dot" /> : null}
            {match.status === 'scheduled'
              ? kickoffLabel(match.startsIn)
              : match.status === 'finished'
                ? 'Përfunduar'
                : match.status === 'halftime'
                  ? 'Pushim'
                  : 'Live'}
          </span>
        </div>
        <TerminalStatusBar />
      </div>

      <main className="mx-auto max-w-[1180px] px-3 py-3">
        <section className="overflow-hidden rounded border border-brand-divider bg-brand-panel/50">
          <div className="grid gap-3 px-3 py-3 sm:grid-cols-[1fr_auto_1fr] sm:items-center sm:gap-5 sm:px-5">
            <TeamBlock match={match} side="home" />
            <div className="flex flex-col items-center gap-1">
              <span className="font-mono text-4xl font-bold tabular-nums leading-none text-white">
                {match.status === 'scheduled' ? '—' : `${match.stats.home.goals}:${match.stats.away.goals}`}
              </span>
              <span
                className={cn(
                  'flex items-center gap-1.5 font-mono text-xs font-bold tabular-nums',
                  live ? 'text-brand-accent' : 'text-brand-textMuted',
                )}
              >
                {live ? <span className="lt-live-dot" /> : null}
                {minuteLabel(match)}
              </span>
              <span className="text-[9px] uppercase tracking-wide text-brand-textMuted">
                {totalCorners(match)} kënde · {totalCards(match)} kartonë
              </span>
            </div>
            <TeamBlock match={match} side="away" align="right" />
          </div>
        </section>

        <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="grid gap-3">
            <section className="overflow-hidden rounded border border-brand-divider bg-brand-panel/50">
              <header className="border-b border-brand-divider px-3 py-2">
                <h2 className="text-[10px] font-bold uppercase tracking-wide text-brand-textMuted">
                  Të gjitha tregjet
                </h2>
              </header>
              <div className="p-2">
                <MarketPanel match={match} groups={groups} />
              </div>
            </section>

            <section className="overflow-hidden rounded border border-brand-divider bg-brand-panel/50">
              <header className="flex items-center justify-between border-b border-brand-divider px-3 py-2">
                <h2 className="text-[10px] font-bold uppercase tracking-wide text-brand-textMuted">
                  Statistikat e ndeshjes
                </h2>
                <span className="font-mono text-[9px] text-brand-textMuted">Live</span>
              </header>
              <div className="grid gap-2.5 px-3 py-3">
                <StatBar
                  label="Zotërimi"
                  home={match.stats.home.possession}
                  away={match.stats.away.possession}
                  format={(value) => `${value}%`}
                />
                <StatBar label="Goditje" home={match.stats.home.shots} away={match.stats.away.shots} />
                <StatBar label="Në portë" home={match.stats.home.onTarget} away={match.stats.away.onTarget} />
                <StatBar
                  label="xG"
                  home={match.stats.home.xg}
                  away={match.stats.away.xg}
                  format={(value) => value.toFixed(2)}
                />
                <StatBar label="Kënde" home={match.stats.home.corners} away={match.stats.away.corners} />
                <StatBar label="Kartonë të verdhë" home={match.stats.home.yellow} away={match.stats.away.yellow} />
                <StatBar label="Kartonë të kuq" home={match.stats.home.red} away={match.stats.away.red} />
              </div>
            </section>
          </div>

          <div className="grid gap-3 self-start">
            <section className="overflow-hidden rounded border border-brand-divider bg-brand-panel/50">
              <header className="flex items-center justify-between border-b border-brand-divider px-3 py-2">
                <h2 className="text-[10px] font-bold uppercase tracking-wide text-brand-textMuted">
                  Lëvizja e koeficientëve
                </h2>
                <span className="font-mono text-[9px] text-brand-textMuted">1X2</span>
              </header>
              <div className="px-2 py-2">
                <OddsChart
                  history={match.history}
                  homeShort={match.home.short}
                  awayShort={match.away.short}
                />
              </div>
              <div className="flex items-center justify-between border-t border-brand-divider px-3 py-1.5 font-mono text-[9px] text-brand-textMuted">
                <span>Hapja {match.history[0]?.home.toFixed(2) ?? '—'}</span>
                <span>Tani {price(match.odds.home)}</span>
              </div>
            </section>

            <section className="overflow-hidden rounded border border-brand-divider bg-brand-panel/50">
              <header className="border-b border-brand-divider px-3 py-2">
                <h2 className="text-[10px] font-bold uppercase tracking-wide text-brand-textMuted">Ngjarjet</h2>
              </header>
              <div className="lt-scroll-y max-h-[320px] overflow-y-auto">
                <Timeline match={match} />
              </div>
            </section>

            {similar.length > 0 ? (
              <section className="overflow-hidden rounded border border-brand-divider bg-brand-panel/50">
                <header className="border-b border-brand-divider px-3 py-2">
                  <h2 className="text-[10px] font-bold uppercase tracking-wide text-brand-textMuted">
                    Të tjera në {league?.name}
                  </h2>
                </header>
                {similar.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onOpenMatch(item.id)}
                    className="flex w-full items-center gap-2 border-b border-brand-divider/50 px-3 py-1.5 text-left transition-colors last:border-b-0 hover:bg-black/20"
                  >
                    <MonogramBadge team={item.home} size="sm" />
                    <MonogramBadge team={item.away} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-[11px] text-brand-text">
                      {item.home.short} – {item.away.short}
                    </span>
                    <span className="font-mono text-[10px] text-brand-textMuted">
                      {item.status === 'scheduled' ? kickoffLabel(item.startsIn) : minuteLabel(item)}
                    </span>
                  </button>
                ))}
              </section>
            ) : null}
          </div>
        </div>
      </main>
    </div>
  );
};

const TeamBlock: React.FC<{ match: Match; side: 'home' | 'away'; align?: 'left' | 'right' }> = ({
  match,
  side,
  align = 'left',
}) => {
  const team = side === 'home' ? match.home : match.away;
  const stats = match.stats[side];
  return (
    <div className={cn('flex items-center gap-2.5', align === 'right' && 'sm:flex-row-reverse sm:text-right')}>
      <MonogramBadge team={team} size="lg" />
      <div className="min-w-0">
        <p className="truncate text-sm font-bold text-white">{team.name}</p>
        <div
          className={cn(
            'mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[9px] text-brand-textMuted',
            align === 'right' && 'sm:justify-end',
          )}
        >
          <span className="flex items-center gap-1">
            <CornerIcon className="h-3 w-3" /> {stats.corners}
          </span>
          <span className="flex items-center gap-1">
            <i className="h-2 w-1.5 rounded-[1px] bg-brand-yellow" /> {stats.yellow}
          </span>
          <span className="flex items-center gap-1">
            <i className="h-2 w-1.5 rounded-[1px] bg-red-500" /> {stats.red}
          </span>
          <span className="flex items-center gap-1">
            <GoalIcon className="h-3 w-3" /> {stats.goals}
          </span>
          <span className="flex items-center gap-1">
            <CardIcon className="h-3 w-3" /> {stats.onTarget} në portë
          </span>
        </div>
      </div>
    </div>
  );
};

export default LiveMatchDetail;
