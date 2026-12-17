import React, { useMemo } from 'react';
import type { Race } from '../../utils/greyhound/types';
import { forecastMarket, winMarket } from '../../utils/greyhound/odds';
import { TrapBadge, cn } from './RaceCard';

/**
 * All markets for one race: win prices for the six traps and the forecast combinations. Both are
 * derived from the runners' prices, so the book stays consistent with what the card shows.
 */
const RaceMarkets: React.FC<{ race: Race; onClose: () => void }> = ({ race, onClose }) => {
  const forecast = useMemo(() => forecastMarket(race.runners), [race]);
  const book = useMemo(() => {
    const prices = winMarket(race.runners.map((runner) => runner.strength));
    const overround = prices.reduce((sum, price) => sum + 1 / price, 0);
    return { prices, overround };
  }, [race]);

  const nameOf = (trap: number) => race.runners.find((runner) => runner.trap === trap)?.name ?? `Nr. ${trap}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Kuotat ${race.track}`}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[88vh] w-full max-w-xl overflow-y-auto rounded-t-lg border border-brand-divider bg-brand-panel sm:rounded-lg"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-center gap-2 border-b border-brand-divider px-3 py-2">
          <h3 className="text-sm font-bold text-white">
            {race.track} · {race.distance}m · {race.grade}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto h-6 rounded border border-brand-divider px-2 text-[10px] text-brand-textMuted hover:text-white"
          >
            Mbyll
          </button>
        </header>

        <div className="px-3 py-2">
          <p className="text-[10px] uppercase tracking-wide text-brand-textMuted">Fitues (Win)</p>
          <div className="mt-1.5 overflow-hidden rounded border border-brand-divider">
            {race.runners.map((runner, index) => (
              <div
                key={runner.trap}
                className="flex items-center gap-2 border-b border-brand-divider/60 px-2 py-1.5 last:border-b-0"
              >
                <TrapBadge trap={runner.trap} size="sm" />
                <span className="min-w-0 flex-1 truncate text-[11px] text-brand-text">{runner.name}</span>
                <span className="font-mono text-[10px] text-brand-textMuted">{runner.form || '—'}</span>
                <span className="font-mono text-[9px] text-brand-textMuted">{book.prices[index].toFixed(2) === runner.odds.toFixed(2) ? runner.fractional : '—'}</span>
                <span className="min-w-[48px] rounded border border-brand-divider bg-black/30 px-1.5 py-0.5 text-right font-mono text-[11px] tabular-nums text-brand-text">
                  {book.prices[index].toFixed(2)}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-1 font-mono text-[9px] text-brand-textMuted">
            Overround {(book.overround * 100).toFixed(1)}%
          </p>
        </div>

        <div className="border-t border-brand-divider px-3 py-2">
          <p className="text-[10px] uppercase tracking-wide text-brand-textMuted">Kombinim 1º–2º (Forecast)</p>
          <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
            {forecast.map((pair) => (
              <div
                key={`${pair.first}-${pair.second}`}
                className={cn('flex items-center gap-2 rounded border border-brand-divider bg-black/20 px-2 py-1')}
              >
                <span className="flex items-center gap-1">
                  <TrapBadge trap={pair.first} size="sm" />
                  <span className="text-[9px] text-brand-textMuted">/</span>
                  <TrapBadge trap={pair.second} size="sm" />
                </span>
                <span className="min-w-0 flex-1 truncate text-[10px] text-brand-text">
                  {nameOf(pair.first)} / {nameOf(pair.second)}
                </span>
                <span className="font-mono text-[9px] text-brand-textMuted">{pair.fractional}</span>
                <span className="min-w-[46px] rounded border border-brand-divider bg-black/30 px-1 py-0.5 text-right font-mono text-[10px] tabular-nums text-brand-text">
                  {pair.odds.toFixed(2)}
                </span>
              </div>
            ))}
          </div>
        </div>

        {race.result ? (
          <div className="border-t border-brand-divider px-3 py-2">
            <p className="text-[10px] uppercase tracking-wide text-brand-textMuted">Rezultati</p>
            <p className="mt-1 text-[11px] text-brand-text">
              {race.result.slice(0, 3).map((trap, index) => (
                <span key={trap}>
                  {index > 0 ? ' · ' : ''}
                  <span className="text-brand-accent">{index + 1}º</span> {nameOf(trap)}
                </span>
              ))}
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
};

export default RaceMarkets;
