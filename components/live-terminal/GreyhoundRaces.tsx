import React, { useEffect, useMemo, useState } from 'react';
import {
  advanceRaces,
  createRaceCard,
  nextRace,
  resultLabel,
  TRAP_STYLE,
  type Greyhound,
  type GreyhoundRace,
} from '../../utils/live/greyhound';
import { price } from '../../utils/live/format';
import { cn } from '../../utils/live/cn';
import { ActivityIcon, ArrowUpRightIcon } from './Icons';

const clockLabel = (seconds: number) => {
  if (seconds <= 0) return "0'00\"";
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60)
    .toString()
    .padStart(2, '0');
  return `${minutes}'${rest}"`;
};

const formatOdds = (value: number) => {
  // Greyhound cards are read as fractional prices (7/4, 5/2) next to the decimal one.
  const decimal = value;
  const numerator = Math.max(1, Math.round((decimal - 1) * 4));
  const denominator = 4;
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(numerator, denominator);
  return { fractional: `${numerator / d}/${denominator / d}`, decimal: price(decimal) };
};

const TrapBadge: React.FC<{ trap: number; size?: 'sm' | 'md' }> = ({ trap, size = 'md' }) => {
  const style = TRAP_STYLE[trap] ?? TRAP_STYLE[6];
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex shrink-0 items-center justify-center rounded font-mono font-bold ring-1 ring-black/40',
        size === 'sm' ? 'h-5 w-5 text-[10px]' : 'h-6 w-6 text-[11px]',
      )}
      style={{ background: style.bg, color: style.text }}
      title={`Nr. ${trap} — ${style.label}`}
    >
      {trap}
    </span>
  );
};

const DogRow: React.FC<{ dog: Greyhound; running: boolean; finished: boolean }> = ({
  dog,
  running,
  finished,
}) => {
  const money = formatOdds(dog.odds);
  return (
    <div
      className={cn(
        'grid grid-cols-[26px_minmax(0,1fr)_auto_auto] items-center gap-2 border-b border-brand-divider/60 px-2.5 py-1.5 last:border-b-0',
        finished && dog.position === 1 && 'bg-brand-accent/10',
      )}
    >
      <TrapBadge trap={dog.trap} />
      <div className="min-w-0">
        <p className="truncate text-[11px] leading-tight text-brand-text">{dog.name}</p>
        <p className="text-[9px] text-brand-textMuted">
          Forma {dog.form}
          {running ? <span className="ml-1 text-brand-accent">· vendi {dog.position}</span> : null}
        </p>
      </div>
      <span className="font-mono text-[9px] text-brand-textMuted">{money.fractional}</span>
      <span className="min-w-[42px] rounded border border-brand-divider bg-black/25 px-1 py-0.5 text-right font-mono text-[11px] tabular-nums text-brand-text">
        {money.decimal}
      </span>
    </div>
  );
};

const RaceCardView: React.FC<{ race: GreyhoundRace; onSelect?: (race: GreyhoundRace) => void }> = ({
  race,
  onSelect,
}) => {
  const running = race.status === 'live';
  const finished = race.status === 'result';
  const progress = race.status === 'upcoming' ? 0 : Math.min(1, race.elapsed / race.duration);

  return (
    <section className="overflow-hidden rounded border border-brand-divider bg-brand-panel/50">
      <header className="flex flex-wrap items-center gap-2 border-b border-brand-divider px-2.5 py-1.5">
        <span className="flex items-center gap-1.5">
          {running ? <span className="lt-live-dot" /> : null}
          <span className="text-[11px] font-bold text-white">{race.track}</span>
        </span>
        <span className="font-mono text-[9px] text-brand-textMuted">
          {race.distance}m · {race.grade}
        </span>
        <span
          className={cn(
            'ml-auto rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wide',
            finished
              ? 'border-brand-divider text-brand-textMuted'
              : running
                ? 'border-brand-accent/60 text-brand-accent'
                : 'border-brand-yellow/50 text-brand-yellow',
          )}
        >
          {finished ? 'Rezultat' : running ? `Në garë ${clockLabel(race.elapsed)}` : `Nis ${clockLabel(race.startsIn)}`}
        </span>
      </header>

      {(running || finished) && (
        <div className="h-1 w-full bg-black/40">
          <div
            className={cn('h-full transition-[width] duration-500', finished ? 'bg-brand-textMuted' : 'bg-brand-accent')}
            style={{ width: `${progress * 100}%` }}
          />
        </div>
      )}

      {race.dogs.map((dog) => (
        <DogRow key={dog.trap} dog={dog} running={running} finished={finished} />
      ))}

      <footer className="flex items-center gap-2 border-t border-brand-divider px-2.5 py-1.5">
        {finished ? (
          <p className="min-w-0 flex-1 truncate text-[10px] text-brand-textMuted">
            <span className="text-brand-accent">1º</span> {resultLabel(race)}
          </p>
        ) : (
          <button
            type="button"
            onClick={() => onSelect?.(race)}
            className="flex h-6 items-center gap-1 rounded border border-brand-divider px-2 text-[10px] text-brand-textMuted transition-colors hover:border-brand-accent/50 hover:text-white"
          >
            <ActivityIcon className="h-3 w-3" /> Kartela
          </button>
        )}
        <span className="ml-auto font-mono text-[9px] text-brand-textMuted">
          {running ? `${Math.round(progress * 100)}%` : finished ? 'Përfunduar' : 'Hapur'}
        </span>
      </footer>
    </section>
  );
};

/**
 * Greyhound races. Their casino's games sit behind a provider iframe with no public feed, so this
 * board runs its own race card: six traps with real fractional and decimal prices, an in-running
 * order and a finishing result, refreshed every second.
 */
const GreyhoundRaces: React.FC = () => {
  const [races, setRaces] = useState<GreyhoundRace[]>(() => createRaceCard());
  const [selected, setSelected] = useState<GreyhoundRace | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      setRaces((current) =>
        advanceRaces(current, 1).map((race, index) =>
          // A published result stays on the card for one tick, then a new race takes its place,
          // so the board never empties or shows the same result twice.
          race.status === 'result' && race.elapsed >= race.duration
            ? nextRace(index + 1, 75 + index * 40)
            : race,
        ),
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const liveCount = races.filter((race) => race.status === 'live').length;
  const inCards = races.filter((race) => race.status === 'live').length;
  const favourite = useMemo(() => {
    const running = races.filter((race) => race.status === 'live');
    if (running.length === 0) return null;
    const race = running[0];
    return { race, dog: [...race.dogs].sort((a, b) => a.odds - b.odds)[0] };
  }, [races]);

  return (
    <div className="grid gap-3">
      <section className="rounded border border-brand-divider bg-brand-panel/50 px-3 py-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
          <span className="text-[10px] font-bold uppercase tracking-wide text-white">Greyhound</span>
          <span className="flex items-center gap-1 text-brand-textMuted">
            <span className="lt-live-dot" />
            <span className="tabular-nums text-brand-accent">{liveCount}</span> në garë
          </span>
          <span className="text-brand-textMuted">
            {inCards} kartela · rifreskim 1s
          </span>
          {favourite ? (
            <span className="ml-auto flex min-w-0 items-center gap-1.5 text-brand-textMuted">
              <ArrowUpRightIcon className="h-3 w-3 text-brand-accent" />
              <span className="truncate">
                Favoriti: <span className="text-brand-text">{favourite.dog.name}</span>{' '}
                <span className="font-mono text-brand-accent">{price(favourite.dog.odds)}</span>
              </span>
            </span>
          ) : null}
        </div>
        <p className="mt-1 text-[10px] leading-relaxed text-brand-textMuted">
          Garat zhvillohen në këtë kartelë; casinò i jashtëm nuk ka feed publik që mund të lexohet.
        </p>
      </section>

      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {races.map((race) => (
          <RaceCardView key={race.id} race={race} onSelect={setSelected} />
        ))}
      </div>

      {selected ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Kartela ${selected.track}`}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4"
          onClick={() => setSelected(null)}
        >
          <div
            className="max-h-[86vh] w-full max-w-lg overflow-y-auto rounded-t-lg border border-brand-divider bg-brand-panel sm:rounded-lg"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="flex items-center justify-between border-b border-brand-divider px-3 py-2">
              <h3 className="text-sm font-bold text-white">
                {selected.track} · {selected.distance}m · {selected.grade}
              </h3>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="h-6 rounded border border-brand-divider px-2 text-[10px] text-brand-textMuted hover:text-white"
              >
                Mbyll
              </button>
            </header>
            <div className="px-3 py-2">
              <p className="text-[10px] uppercase tracking-wide text-brand-textMuted">Kuotat e çdo qeni</p>
              <div className="mt-1.5 overflow-hidden rounded border border-brand-divider">
                {selected.dogs.map((dog) => {
                  const money = formatOdds(dog.odds);
                  return (
                    <div
                      key={dog.trap}
                      className="flex items-center gap-2 border-b border-brand-divider/60 px-2 py-1.5 last:border-b-0"
                    >
                      <TrapBadge trap={dog.trap} size="sm" />
                      <span className="min-w-0 flex-1 truncate text-[11px] text-brand-text">{dog.name}</span>
                      <span className="font-mono text-[10px] text-brand-textMuted">{dog.form}</span>
                      <span className="font-mono text-[9px] text-brand-textMuted">{money.fractional}</span>
                      <span className="rounded border border-brand-divider bg-black/25 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-brand-text">
                        {money.decimal}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default GreyhoundRaces;
