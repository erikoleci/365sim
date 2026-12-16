import React from 'react';
import type { MarketGroup, Match } from '../../utils/live/types';
import { price } from '../../utils/live/format';
import { useLiveFeed } from '../../utils/live/LiveFeedContext';
import { cn } from '../../utils/live/cn';

interface MarketPanelProps {
  match: Match;
  groups: MarketGroup[];
}

/** Every market of one match: 1X2, goals, both teams to score, next goal, corners, cards. */
const MarketPanel: React.FC<MarketPanelProps> = ({ match, groups }) => {
  const { tickOf } = useLiveFeed();
  const closed = match.status === 'finished';

  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {groups.map((group) => (
        <section key={group.id} className="overflow-hidden rounded border border-brand-divider bg-brand-panel/60">
          <header className="flex items-center justify-between border-b border-brand-divider px-3 py-2">
            <h3 className="text-[10px] font-bold uppercase tracking-wide text-brand-textMuted">{group.label}</h3>
            {closed ? <span className="text-[9px] uppercase text-brand-textMuted/70">Mbyllur</span> : null}
          </header>
          <div className={cn('grid gap-1.5 p-2', group.columns === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
            {group.selections.map((selection) => {
              const tick = tickOf(match.id, selection.id);
              const disabled = closed || !selection.price;
              return (
                <div
                  key={selection.id}
                  className={cn(
                    'rounded border border-brand-divider bg-black/20 px-2 py-1.5',
                    disabled && 'opacity-45',
                    tick === 'up' && 'lt-tick-up',
                    tick === 'down' && 'lt-tick-down',
                  )}
                >
                  <div className="flex items-center justify-between text-[10px] text-brand-textMuted">
                    <span className="font-semibold uppercase">{selection.label}</span>
                    {selection.hint ? <span className="truncate pl-1">{selection.hint}</span> : null}
                  </div>
                  <p
                    className={cn(
                      'font-mono text-sm font-bold tabular-nums leading-tight text-brand-text',
                      tick === 'up' && 'text-brand-accent',
                      tick === 'down' && 'text-red-400',
                    )}
                  >
                    {price(selection.price)}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
};

export default MarketPanel;
