import React from 'react';
import type { Match, MatchEvent } from '../../utils/live/types';
import { cn } from '../../utils/live/cn';

const KIND_META: Record<MatchEvent['kind'], { label: string; dot: string; text: string }> = {
  goal: { label: 'Gol', dot: 'bg-brand-accent', text: 'text-brand-accent' },
  yellow: { label: 'Karton i verdhë', dot: 'bg-brand-yellow', text: 'text-brand-yellow' },
  red: { label: 'Karton i kuq', dot: 'bg-red-500', text: 'text-red-400' },
  corner: { label: 'Kënd', dot: 'bg-sky-400', text: 'text-sky-300' },
  kickoff: { label: 'Fillimi', dot: 'bg-brand-textMuted', text: 'text-brand-textMuted' },
  halftime: { label: 'Pushim', dot: 'bg-brand-textMuted', text: 'text-brand-textMuted' },
  fulltime: { label: 'Fund', dot: 'bg-brand-textMuted', text: 'text-brand-textMuted' },
};

interface TimelineProps {
  match: Match;
  limit?: number;
}

/** Newest event first; every row is one goal, card or corner with its minute. */
const Timeline: React.FC<TimelineProps> = ({ match, limit }) => {
  const events = [...match.events].reverse();
  const visible = typeof limit === 'number' ? events.slice(0, limit) : events;

  if (visible.length === 0) {
    return <p className="px-3 py-6 text-center text-xs text-brand-textMuted">Nuk ka ngjarje ende.</p>;
  }

  return (
    <ol className="divide-y divide-brand-divider/60">
      {visible.map((event) => {
        const meta = KIND_META[event.kind];
        const sideLabel =
          event.side === 'home' ? match.home.short : event.side === 'away' ? match.away.short : null;
        return (
          <li key={event.id} className="flex items-start gap-3 px-3 py-2">
            <span className="mt-0.5 w-8 shrink-0 font-mono text-[11px] tabular-nums text-brand-textMuted">
              {event.kind === 'kickoff' ? "0'" : `${event.minute}'`}
            </span>
            <span className={cn('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', meta.dot)} />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-xs leading-tight">
                <span className={cn('font-semibold', meta.text)}>{meta.label}</span>
                {sideLabel ? (
                  <span className="rounded border border-brand-divider px-1 py-px font-mono text-[9px] text-brand-textMuted">
                    {sideLabel}
                  </span>
                ) : null}
              </p>
              <p className="truncate text-[11px] text-brand-textMuted">
                {event.player ?? event.detail ?? ''}
                {event.player && event.detail ? <span className="opacity-70"> · {event.detail}</span> : null}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
};

export default Timeline;
