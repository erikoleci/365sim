import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIcon,
  ArrowUpRightIcon,
  CardIcon,
  CornerIcon,
  GoalIcon,
  LayersIcon,
} from './Icons';
import { LEAGUE_BY_ID, LEAGUES } from '../../utils/live/data';
import { minuteLabel, totalCards, totalCorners } from '../../utils/live/format';
import { useLiveFeed } from '../../utils/live/LiveFeedContext';
import type { Match, MatchEvent } from '../../utils/live/types';
import { cn } from '../../utils/live/cn';
import MonogramBadge from './MonogramBadge';
import MatchRow from './MatchRow';
import TerminalFilterBar, { type TerminalSort, type TerminalStatusFilter } from './TerminalFilterBar';
import TerminalStatusBar from './TerminalStatusBar';
import GreyhoundRaces from './GreyhoundRaces';

const inPlay = (match: Match) => match.status === 'live' || match.status === 'halftime';

interface LiveTerminalProps {
  onOpenMatch: (id: string) => void;
}

interface LeagueOption {
  id: string;
  name: string;
  country: string;
  hue: number;
}

/**
 * The competitions shown are the ones provider 1 actually sends, not a fixed list: the known
 * dataset keeps its order and colours, and a competition the feed introduces appears with the name
 * and country it came with instead of being dropped from the board.
 */
function leaguesFrom(matches: Match[]): LeagueOption[] {
  const seen = new Map<string, LeagueOption>();
  matches.forEach((match) => {
    if (seen.has(match.leagueId)) return;
    const known = LEAGUE_BY_ID[match.leagueId];
    seen.set(
      match.leagueId,
      known
        ? { id: known.id, name: known.name, country: known.country, hue: known.hue }
        : {
            id: match.leagueId,
            name: match.leagueName ?? match.leagueId,
            country: match.country ?? '',
            hue: match.home.hue,
          },
    );
  });
  const known = LEAGUES.filter((item) => seen.has(item.id)).map((item) => seen.get(item.id) as LeagueOption);
  const extra = Array.from(seen.values()).filter((item) => !LEAGUES.some((knownLeague) => knownLeague.id === item.id));
  return [...known, ...extra];
}

const LiveTerminal: React.FC<LiveTerminalProps> = ({ onOpenMatch }) => {
  const { matches } = useLiveFeed();
  const [view, setView] = useState<'football' | 'greyhound'>('football');
  const [status, setStatus] = useState<TerminalStatusFilter>('all');
  const [league, setLeague] = useState('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<TerminalSort>('league');
  const leagues = useMemo(() => leaguesFrom(matches), [matches]);

  const counts = useMemo<Record<TerminalStatusFilter, number>>(
    () => ({
      live: matches.filter(inPlay).length,
      scheduled: matches.filter((match) => match.status === 'scheduled').length,
      finished: matches.filter((match) => match.status === 'finished').length,
      all: matches.length,
    }),
    [matches],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return matches
      .filter((match) => {
        if (status === 'live' && !inPlay(match)) return false;
        if (status === 'scheduled' && match.status !== 'scheduled') return false;
        if (status === 'finished' && match.status !== 'finished') return false;
        if (league !== 'all' && match.leagueId !== league) return false;
        if (!needle) return true;
        const leagueName = match.leagueName ?? LEAGUE_BY_ID[match.leagueId]?.name ?? '';
        return [match.home.name, match.away.name, leagueName].some((value) =>
          value.toLowerCase().includes(needle),
        );
      })
      .sort((a, b) => {
        if (sort === 'goals') {
          return (
            b.stats.home.goals + b.stats.away.goals - (a.stats.home.goals + a.stats.away.goals) ||
            a.minute - b.minute
          );
        }
        if (sort === 'minute') return b.minute - a.minute;
        return a.leagueId.localeCompare(b.leagueId) || a.minute - b.minute;
      });
  }, [matches, status, league, query, sort]);

  const grouped = useMemo(() => {
    const map = new Map<string, Match[]>();
    filtered.forEach((match) => {
      const list = map.get(match.leagueId) ?? [];
      list.push(match);
      map.set(match.leagueId, list);
    });
    return leagues.filter((item) => map.has(item.id)).map((item) => ({
      league: item,
      matches: map.get(item.id) ?? [],
    }));
  }, [filtered, leagues]);

  const latestEvents = useMemo(() => {
    const entries: { match: Match; event: MatchEvent }[] = [];
    matches
      .filter(inPlay)
      .forEach((match) => match.events.slice(-4).forEach((event) => entries.push({ match, event })));
    return entries.slice(-9).reverse();
  }, [matches]);

  const goals = matches.reduce((sum, match) => sum + match.stats.home.goals + match.stats.away.goals, 0);
  const corners = matches.reduce((sum, match) => sum + totalCorners(match), 0);
  const cards = matches.reduce((sum, match) => sum + totalCards(match), 0);

  const resetFilters = useCallback(() => {
    setStatus('all');
    setLeague('all');
    setQuery('');
  }, []);

  return (
    <div className="min-h-screen bg-brand-bg pb-16 text-brand-text md:pb-0">
      <div className="border-b border-brand-divider bg-brand-header/20">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-3 px-3 py-3">
          <span className="flex h-8 w-8 items-center justify-center rounded bg-brand-accent text-black">
            <ActivityIcon className="h-4 w-4" strokeWidth={2.6} />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-bold uppercase leading-none tracking-tight text-white">
              Terminali live
            </h1>
            <p className="mt-1 text-[11px] text-brand-textMuted">
              Koeficientët live · gola · kartonë · kënde për çdo ndeshje
            </p>
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            <div className="mr-1 flex items-center gap-0.5 rounded border border-brand-divider bg-black/30 p-0.5">
              {([
                { id: 'football', label: 'Futboll' },
                { id: 'greyhound', label: 'Greyhound' },
              ] as const).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setView(tab.id)}
                  aria-pressed={view === tab.id}
                  className={cn(
                    'h-6 rounded px-2 text-[10px] font-bold uppercase tracking-wide transition-colors',
                    view === tab.id ? 'bg-brand-accent text-black' : 'text-brand-textMuted hover:text-white',
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <Kpi label="Gola" value={goals} />
            <Kpi label="Kënde" value={corners} />
            <Kpi label="Kartonë" value={cards} />
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-[1280px] px-3 py-3">
        <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_300px]">
          <section className="overflow-hidden rounded border border-brand-divider bg-brand-panel/50">
            <TerminalStatusBar />
            <TerminalFilterBar
              status={status}
              onStatus={setStatus}
              league={league}
              onLeague={setLeague}
              leagues={leagues}
              query={query}
              onQuery={setQuery}
              sort={sort}
              onSort={setSort}
              counts={counts}
            />

            {grouped.length === 0 ? (
              <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
                <LayersIcon className="h-6 w-6 text-brand-textMuted" />
                <p className="text-xs text-brand-textMuted">Nuk ka ndeshje që përputhen me filtrat.</p>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="h-7 rounded bg-brand-accent px-3 text-[11px] font-bold text-black"
                >
                  Pastro filtrat
                </button>
              </div>
            ) : (
              grouped.map(({ league: meta, matches: leagueMatches }) => (
                <div key={meta.id}>
                  <div className="flex items-center gap-2 border-b border-brand-divider bg-black/25 px-3 py-1.5">
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: `hsl(${meta.hue} 70% 62%)` }}
                    />
                    <h2 className="text-[10px] font-bold uppercase tracking-wide text-white">{meta.name}</h2>
                    <span className="text-[9px] uppercase text-brand-textMuted/80">{meta.country}</span>
                    <span className="ml-auto font-mono text-[9px] text-brand-textMuted">
                      {leagueMatches.length} ndeshje
                    </span>
                  </div>
                  {leagueMatches.map((match) => (
                    <MatchRow key={match.id} match={match} onOpen={onOpenMatch} />
                  ))}
                </div>
              ))
            )}

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-brand-divider bg-black/20 px-3 py-1.5 text-[9px] text-brand-textMuted">
              <span className="flex items-center gap-1">
                <i className="h-2 w-3 rounded-[1px] bg-brand-yellow" /> Karton i verdhë
              </span>
              <span className="flex items-center gap-1">
                <i className="h-2 w-3 rounded-[1px] bg-red-500" /> Karton i kuq
              </span>
              <span className="flex items-center gap-1">
                <CornerIcon className="h-3 w-3" /> Kënde
              </span>
              <span className="ml-auto flex items-center gap-1">
                <ArrowUpRightIcon className="h-3 w-3 text-brand-accent" /> çmim në rritje
              </span>
              <span className="flex items-center gap-1">
                <ArrowUpRightIcon className="h-3 w-3 rotate-90 text-red-400" /> çmim në rënie
              </span>
            </div>
          </section>

          <aside className="grid gap-3 self-start xl:sticky xl:top-2">
            <section className="overflow-hidden rounded border border-brand-divider bg-brand-panel/50">
              <header className="flex items-center justify-between border-b border-brand-divider px-3 py-2">
                <h2 className="text-[10px] font-bold uppercase tracking-wide text-brand-textMuted">
                  Ngjarjet e fundit
                </h2>
                <span className="lt-live-dot" />
              </header>
              {latestEvents.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-brand-textMuted">
                  Nuk ka ngjarje live në këtë moment.
                </p>
              ) : (
                <ul className="divide-y divide-brand-divider/50">
                  {latestEvents.map(({ match, event }) => (
                    <li key={`${match.id}-${event.id}`}>
                      <button
                        type="button"
                        onClick={() => onOpenMatch(match.id)}
                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors hover:bg-black/20"
                      >
                        <EventIcon kind={event.kind} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[11px] text-brand-text">
                            {event.player ?? eventLabel(event)}
                          </span>
                          <span className="flex items-center gap-1 text-[9px] text-brand-textMuted">
                            <span className="font-mono">{minuteLabel(match)}</span>
                            <span className="truncate">
                              {match.home.short} {match.stats.home.goals}-{match.stats.away.goals}{' '}
                              {match.away.short}
                            </span>
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="overflow-hidden rounded border border-brand-divider bg-brand-panel/50">
              <header className="border-b border-brand-divider px-3 py-2">
                <h2 className="text-[10px] font-bold uppercase tracking-wide text-brand-textMuted">
                  Linjat e ditës
                </h2>
              </header>
              <div className="divide-y divide-brand-divider/50">
                {matches
                  .filter(inPlay)
                  .slice(0, 5)
                  .map((match) => (
                    <button
                      key={match.id}
                      type="button"
                      onClick={() => onOpenMatch(match.id)}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-black/20"
                    >
                      <MonogramBadge team={match.home} size="sm" />
                      <MonogramBadge team={match.away} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[11px] text-brand-text">
                          {match.home.short} – {match.away.short}
                        </span>
                        <span className="text-[9px] text-brand-textMuted">
                          {match.odds.cornersLine.toFixed(1)} kënde · {match.odds.cardsLine.toFixed(1)} kartonë
                        </span>
                      </span>
                      <span className="font-mono text-[10px] text-brand-textMuted">{minuteLabel(match)}</span>
                    </button>
                  ))}
              </div>
            </section>

            <section className="rounded border border-brand-divider bg-brand-panel/50 px-3 py-2.5">
              <p className="text-[9px] uppercase tracking-wide text-brand-textMuted/80">Transparencë</p>
              <p className="mt-1 text-[10px] leading-relaxed text-brand-textMuted">
                {matches.length} ndeshje, të rifreskuara çdo 1.5 sekonda. Koeficientët janë vetëm
                informative dhe nuk përbëjnë ofertë bastimi.
              </p>
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
};

const Kpi: React.FC<{ label: string; value: number }> = ({ label, value }) => (
  <div className="rounded border border-brand-divider bg-black/25 px-2 py-1 text-center">
    <p className="font-mono text-sm font-bold tabular-nums text-white">{value}</p>
    <p className="text-[8px] uppercase tracking-wide text-brand-textMuted">{label}</p>
  </div>
);

const EventIcon: React.FC<{ kind: MatchEvent['kind'] }> = ({ kind }) => {
  if (kind === 'goal') return <GoalIcon className="h-3.5 w-3.5 shrink-0 text-brand-accent" />;
  if (kind === 'corner') return <CornerIcon className="h-3.5 w-3.5 shrink-0 text-sky-300" />;
  if (kind === 'yellow') return <CardIcon className="h-3.5 w-3.5 shrink-0 text-brand-yellow" />;
  if (kind === 'red') return <CardIcon className="h-3.5 w-3.5 shrink-0 text-red-400" />;
  return <ActivityIcon className="h-3.5 w-3.5 shrink-0 text-brand-textMuted" />;
};

function eventLabel(event: MatchEvent): string {
  switch (event.kind) {
    case 'goal':
      return 'Gol';
    case 'corner':
      return 'Kënd';
    case 'yellow':
      return 'Karton i verdhë';
    case 'red':
      return 'Karton i kuq';
    case 'halftime':
      return 'Pushim';
    case 'fulltime':
      return 'Fund';
    default:
      return 'Fillimi';
  }
}

export default LiveTerminal;
export { inPlay };
