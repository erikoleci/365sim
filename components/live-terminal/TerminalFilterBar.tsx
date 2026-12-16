import React from 'react';
import { SearchIcon, SlidersIcon } from './Icons';
import { cn } from '../../utils/live/cn';

export type TerminalStatusFilter = 'live' | 'scheduled' | 'finished' | 'all';
export type TerminalSort = 'league' | 'minute' | 'goals';

interface LeagueChip {
  id: string;
  name: string;
  country: string;
  hue: number;
}

interface TerminalFilterBarProps {
  status: TerminalStatusFilter;
  onStatus: (value: TerminalStatusFilter) => void;
  league: string;
  onLeague: (value: string) => void;
  /** Competitions present in the feed right now, in board order. */
  leagues: LeagueChip[];
  query: string;
  onQuery: (value: string) => void;
  sort: TerminalSort;
  onSort: (value: TerminalSort) => void;
  counts: Record<TerminalStatusFilter, number>;
}

const STATUS_TABS: { id: TerminalStatusFilter; label: string }[] = [
  { id: 'live', label: 'Në lojë' },
  { id: 'scheduled', label: 'Shtyrë' },
  { id: 'finished', label: 'Përfunduar' },
  { id: 'all', label: 'Të gjitha' },
];

const TerminalFilterBar: React.FC<TerminalFilterBarProps> = ({
  status,
  onStatus,
  league,
  onLeague,
  leagues,
  query,
  onQuery,
  sort,
  onSort,
  counts,
}) => (
  <div className="border-b border-brand-divider bg-black/15 px-3 py-2">
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-1 rounded border border-brand-divider bg-black/30 p-0.5">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => onStatus(tab.id)}
            className={cn(
              'flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium transition-colors',
              status === tab.id ? 'bg-brand-accent text-black' : 'text-brand-textMuted hover:bg-white/5 hover:text-white',
            )}
          >
            {tab.label}
            <span className={cn('tabular-nums text-[10px]', status === tab.id ? 'text-black/60' : 'opacity-60')}>
              {counts[tab.id]}
            </span>
          </button>
        ))}
      </div>

      <div className="relative ml-auto w-full sm:w-48">
        <SearchIcon className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-brand-textMuted" />
        <input
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          placeholder="Kërko skuadër ose ligë"
          aria-label="Kërko skuadër ose ligë"
          className="h-7 w-full rounded border border-brand-divider bg-black/30 pl-7 pr-2 text-[11px] text-white placeholder:text-brand-textMuted/70 focus:border-brand-accent/60 focus:outline-none"
        />
      </div>

      <label className="flex h-7 items-center gap-1 rounded border border-brand-divider bg-black/30 pl-1.5 pr-1 text-[11px] text-brand-textMuted">
        <SlidersIcon className="h-3.5 w-3.5 opacity-70" />
        <span className="sr-only">Rendit</span>
        <select
          value={sort}
          onChange={(event) => onSort(event.target.value as TerminalSort)}
          className="h-full bg-transparent pr-0.5 text-[11px] text-brand-textMuted focus:outline-none"
        >
          <option value="league">Sipas ligës</option>
          <option value="minute">Sipas minutës</option>
          <option value="goals">Sipas golave</option>
        </select>
      </label>
    </div>

    <div className="lt-scroll-x mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5">
      <button
        type="button"
        onClick={() => onLeague('all')}
        className={cn(
          'shrink-0 rounded border px-2 py-1 text-[10px] transition-colors',
          league === 'all'
            ? 'border-brand-accent/60 bg-brand-accent/15 text-brand-accent'
            : 'border-brand-divider text-brand-textMuted hover:text-white',
        )}
      >
        Të gjitha ligat
      </button>
      {leagues.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onLeague(item.id)}
          className={cn(
            'flex shrink-0 items-center gap-1 rounded border px-2 py-1 text-[10px] transition-colors',
            league === item.id
              ? 'border-brand-accent/60 bg-brand-accent/15 text-brand-accent'
              : 'border-brand-divider text-brand-textMuted hover:text-white',
          )}
        >
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ background: `hsl(${item.hue} 70% 62%)` }} />
          {item.name}
        </button>
      ))}
    </div>
  </div>
);

export default TerminalFilterBar;
