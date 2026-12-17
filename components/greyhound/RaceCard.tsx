import React from 'react';
import type { Race, Runner } from '../../utils/greyhound/types';
import { TRAP_STYLE, raceStatusLabel } from '../../utils/greyhound/card';

export const cn = (...values: Array<string | false | null | undefined>) => values.filter(Boolean).join(' ');

const clock = (ms: number) =>
  new Intl.DateTimeFormat('sq-AL', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));

export const TrapBadge: React.FC<{ trap: number; size?: 'sm' | 'md' }> = ({ trap, size = 'md' }) => {
  const style = TRAP_STYLE[trap] ?? TRAP_STYLE[6];
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex shrink-0 items-center justify-center rounded font-mono font-bold ring-1 ring-black/50',
        size === 'sm' ? 'h-5 w-5 text-[10px]' : 'h-6 w-6 text-[11px]',
      )}
      style={{ background: style.bg, color: style.text }}
      title={`Nr. ${trap} — ${style.label}`}
    >
      {trap}
    </span>
  );
};

const RunnerRow: React.FC<{ runner: Runner; place?: number; leader?: boolean }> = ({ runner, place, leader }) => (
  <div
    className={cn(
      'grid grid-cols-[24px_minmax(0,1fr)_auto_auto] items-center gap-2 border-b border-brand-divider/60 px-2.5 py-1.5 last:border-b-0',
      leader && 'bg-brand-accent/10',
    )}
  >
    <TrapBadge trap={runner.trap} size="sm" />
    <div className="min-w-0">
      <p className="truncate text-[11px] leading-tight text-brand-text">{runner.name}</p>
      <p className="text-[9px] text-brand-textMuted">
        Forma {runner.form || '—'}
        {place ? <span className="ml-1 text-brand-accent">· {place}º</span> : null}
      </p>
    </div>
    <span className="font-mono text-[9px] text-brand-textMuted">{runner.fractional}</span>
    <span className="min-w-[46px] rounded border border-brand-divider bg-black/30 px-1.5 py-0.5 text-right font-mono text-[11px] tabular-nums text-brand-text">
      {runner.odds.toFixed(2)}
    </span>
  </div>
);

/** One race: header with the off time, six priced runners and the running order. */
export const RaceCard: React.FC<{ race: Race; now: number; onOpen: (race: Race) => void }> = ({ race, now, onOpen }) => {
  const live = race.status === 'live';
  const done = race.status === 'result';
  const leader = race.positions[0];
  const placeOf = (trap: number) => {
    const index = race.positions.indexOf(trap);
    return index >= 0 && (live || done) ? index + 1 : undefined;
  };

  return (
    <section className="overflow-hidden rounded border border-brand-divider bg-brand-panel/50">
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-brand-divider px-2.5 py-1.5">
        <span className="flex items-center gap-1.5">
          {live ? <span className="gh-live-dot" /> : null}
          <span className="text-[11px] font-bold text-white">{race.track}</span>
        </span>
        <span className="font-mono text-[9px] text-brand-textMuted">
          {race.distance}m · {race.grade}
        </span>
        <span className="ml-auto font-mono text-[10px] tabular-nums text-brand-textMuted">{clock(race.startsAt)}</span>
        <span
          className={cn(
            'rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wide',
            done
              ? 'border-brand-divider text-brand-textMuted'
              : live
                ? 'border-brand-accent/60 text-brand-accent'
                : 'border-brand-yellow/50 text-brand-yellow',
          )}
        >
          {raceStatusLabel(race, now)}
        </span>
      </header>

      {(live || done) && (
        <div className="h-1 w-full bg-black/40">
          <div
            className={cn('h-full', done ? 'bg-brand-textMuted' : 'bg-brand-accent')}
            style={{ width: `${Math.min(100, (race.elapsed / Math.max(1, 11 + race.distance / 45)) * 100)}%` }}
          />
        </div>
      )}

      {race.runners.map((runner) => (
        <RunnerRow key={runner.trap} runner={runner} place={placeOf(runner.trap)} leader={leader === runner.trap} />
      ))}

      <footer className="flex items-center gap-2 border-t border-brand-divider px-2.5 py-1.5">
        <button
          type="button"
          onClick={() => onOpen(race)}
          className="h-6 rounded border border-brand-divider px-2 text-[10px] text-brand-textMuted transition-colors hover:border-brand-accent/50 hover:text-white"
        >
          Kuotat
        </button>
        <span className="ml-auto font-mono text-[9px] text-brand-textMuted">
          {race.source === 'feed' ? 'Feed' : 'Kartelë'}
        </span>
      </footer>
    </section>
  );
};
