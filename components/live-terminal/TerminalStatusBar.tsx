import React from 'react';
import { PauseIcon, PlayIcon, RadioIcon, RefreshIcon } from './Icons';
import { useLiveFeed } from '../../utils/live/LiveFeedContext';
import { clock } from '../../utils/live/format';
import { SOURCE_ORDER } from '../../utils/live/chain';
import { cn } from '../../utils/live/cn';

/** Thin strip above the board: how many are in play, how many goals, when it last refreshed. */
const TerminalStatusBar: React.FC = () => {
  const { matches, paused, setPaused, refresh, providerLabel, state } = useLiveFeed();
  const live = matches.filter((match) => match.status === 'live' || match.status === 'halftime').length;
  const goals = matches.reduce((sum, match) => sum + match.stats.home.goals + match.stats.away.goals, 0);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-brand-divider bg-black/25 px-3 py-2 text-[11px]">
      <span className="flex items-center gap-1.5 text-brand-textMuted">
        <RadioIcon className="h-3.5 w-3.5 text-brand-accent" />
        <span className="font-bold uppercase tracking-wide text-white">Live</span>
        <span className="tabular-nums text-brand-accent">{live}</span>
        <span>ndeshje</span>
      </span>

      <span className="hidden h-3 w-px bg-brand-divider sm:block" />

      <span className="flex items-center gap-1.5">
        <span className="text-[10px] uppercase tracking-wide text-brand-textMuted/80">Gola</span>
        <span className="tabular-nums text-white">{goals}</span>
      </span>

      <span className="hidden h-3 w-px bg-brand-divider sm:block" />

      <span className="flex items-center gap-1.5">
        <span className="text-[10px] uppercase tracking-wide text-brand-textMuted/80">Përditësim</span>
        <span className="tabular-nums text-brand-textMuted">{clock(state.updatedAt)}</span>
      </span>

      <span className="hidden h-3 w-px bg-brand-divider md:block" />

      <span className="hidden items-center gap-1.5 md:flex">
        <span className="text-[10px] uppercase tracking-wide text-brand-textMuted/80">Burimi</span>
        <span className="text-brand-textMuted">1-3plus.org</span>
      </span>

      <span className="hidden items-center gap-1 lg:flex" aria-label="Rendi i burimeve">
        {SOURCE_ORDER.map((source, index) => (
          <span key={source.id} className="flex items-center gap-1" title={`${source.label} — ${source.provides}`}>
            {index > 0 ? <span aria-hidden="true" className="text-brand-divider">→</span> : null}
            <span
              className={cn(
                'rounded border px-1 py-px font-mono text-[9px]',
                source.id === '3plus'
                  ? 'border-brand-accent/50 text-brand-accent'
                  : 'border-brand-divider text-brand-textMuted',
              )}
            >
              {source.label}
            </span>
          </span>
        ))}
      </span>
      <span className="sr-only">{providerLabel}</span>

      <div className="ml-auto flex items-center gap-1.5">
        <button
          type="button"
          onClick={refresh}
          className="flex h-6 items-center gap-1 rounded border border-brand-divider px-1.5 text-[10px] text-brand-textMuted transition-colors hover:border-brand-accent/50 hover:text-white"
        >
          <RefreshIcon className={cn('h-3 w-3', !paused && 'text-brand-accent')} />
          Rifresko
        </button>
        <button
          type="button"
          onClick={() => setPaused(!paused)}
          aria-pressed={paused}
          className={cn(
            'flex h-6 items-center gap-1 rounded border px-1.5 text-[10px] transition-colors',
            paused
              ? 'border-brand-accent/60 bg-brand-accent/15 text-brand-accent'
              : 'border-brand-divider text-brand-textMuted hover:border-brand-accent/50 hover:text-white',
          )}
        >
          {paused ? <PlayIcon className="h-3 w-3" /> : <PauseIcon className="h-3 w-3" />}
          {paused ? 'Vazhdo' : 'Pauzë'}
        </button>
      </div>
    </div>
  );
};

export default TerminalStatusBar;
