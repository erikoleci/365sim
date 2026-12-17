import React, { useEffect, useMemo, useState } from 'react';
import { advanceCard, currentCard, refreshCard } from '../../utils/greyhound/card';
import { feedConfigured, loadFeedRaces } from '../../utils/greyhound/feed';
import { priceFromOdds } from '../../utils/greyhound/odds';
import type { Race } from '../../utils/greyhound/types';
import { RaceCard, cn } from './RaceCard';
import RaceMarkets from './RaceMarkets';

type StatusFilter = 'all' | 'upcoming' | 'live' | 'result';

const STATUS_TABS: Array<{ id: StatusFilter; label: string }> = [
  { id: 'all', label: 'Të gjitha' },
  { id: 'live', label: 'Në garë' },
  { id: 'upcoming', label: 'Nisje' },
  { id: 'result', label: 'Rezultate' },
];

/**
 * Greyhound board.
 *
 * Their casino keeps the dogs inside a provider iframe with no public feed we may read, so the
 * board is honest about its source: with `VITE_GREYHOUND_FEED_URL` set it shows those meetings and
 * prices; without it, it runs its own race card with real tracks, off times and prices.
 */
const GreyhoundBoard: React.FC = () => {
  const [races, setRaces] = useState<Race[]>(() => currentCard());
  const [feed, setFeed] = useState<'card' | 'feed' | 'loading'>(feedConfigured() ? 'loading' : 'card');
  const [track, setTrack] = useState<string>('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [open, setOpen] = useState<Race | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // One clock drives both the countdowns and the in-running order.
  useEffect(() => {
    const id = window.setInterval(() => {
      const stamp = Date.now();
      setNow(stamp);
      setRaces((current) => refreshCard(advanceCard(current, stamp), stamp));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // A configured feed is read once on mount; if it fails, the local card stays up.
  useEffect(() => {
    if (!feedConfigured()) return;
    const controller = new AbortController();
    loadFeedRaces(controller.signal).then((races) => {
      if (!races) {
        setFeed('card');
        return;
      }
      setRaces(races);
      setFeed('feed');
    });
    return () => controller.abort();
  }, []);

  const tracks = useMemo(() => {
    const names = Array.from(new Set(races.map((race) => race.track))).sort((a, b) => a.localeCompare(b));
    return ['all', ...names];
  }, [races]);

  const visible = races.filter(
    (race) => (track === 'all' || race.track === track) && (status === 'all' || race.status === status),
  );

  const liveCount = races.filter((race) => race.status === 'live').length;
  const nextUp = races.find((race) => race.status === 'upcoming');

  return (
    <div className="min-h-screen bg-brand-bg pb-10 text-brand-text">
      <header className="border-b border-brand-divider bg-brand-panel/60">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
          <a
            href="/"
            className="text-[11px] font-bold uppercase tracking-wide text-brand-yellow transition-colors hover:text-white"
          >
            ← Kthehu
          </a>
          <h1 className="text-sm font-bold text-white">Greyhound · Garat me qen</h1>
          <span className="flex items-center gap-1.5 text-[10px] text-brand-textMuted">
            <span className={cn('gh-live-dot', liveCount === 0 && 'opacity-40')} />
            <span className="tabular-nums text-brand-accent">{liveCount}</span> në garë
          </span>
          <span className="ml-auto rounded border border-brand-divider px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wide text-brand-textMuted">
            {feed === 'feed' ? 'Feed live' : feed === 'loading' ? 'Duke lexuar feed' : 'Kartelë vendore'}
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-3 py-3">
        <section className="rounded border border-brand-divider bg-brand-panel/50 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1">
              {STATUS_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatus(tab.id)}
                  className={cn(
                    'h-6 rounded border px-2 text-[10px] transition-colors',
                    status === tab.id
                      ? 'border-brand-accent/70 bg-brand-accent/10 text-white'
                      : 'border-brand-divider text-brand-textMuted hover:text-white',
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <label className="ml-auto flex items-center gap-1.5 text-[10px] text-brand-textMuted">
              <span className="uppercase tracking-wide">Pistë</span>
              <select
                value={track}
                onChange={(event) => setTrack(event.target.value)}
                className="h-6 rounded border border-brand-divider bg-brand-bg px-1 text-[10px] text-brand-text focus:border-brand-accent/60 focus:outline-none"
              >
                {tracks.map((name) => (
                  <option key={name} value={name}>
                    {name === 'all' ? 'Të gjitha pistat' : name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="mt-1.5 text-[10px] leading-relaxed text-brand-textMuted">
            {nextUp ? (
              <>
                Nisja tjetër: <span className="text-brand-text">{nextUp.track}</span> ·{' '}
                <span className="font-mono">{nextUp.distance}m</span> · favoriti{' '}
                <span className="text-brand-text">
                  {[...nextUp.runners].sort((a, b) => a.odds - b.odds)[0]?.name}
                </span>{' '}
                <span className="font-mono text-brand-accent">
                  {priceFromOdds([...nextUp.runners].sort((a, b) => a.odds - b.odds)[0]?.odds ?? 0)}
                </span>
              </>
            ) : (
              'Të gjitha garat e kartelës janë në pistë ose të mbyllura.'
            )}
          </p>
          {!feedConfigured() ? (
            <p className="mt-1 text-[9px] leading-relaxed text-brand-textMuted">
              Casinò i jashtëm i qenve shfaqet vetëm brenda kuadrit të ofruesit dhe nuk ka feed publik; kjo
              kartelë ndërtohet nga vetë faqja.
            </p>
          ) : null}
        </section>

        {visible.length === 0 ? (
          <p className="mt-6 text-center text-[11px] text-brand-textMuted">Nuk ka gara për këtë filtër.</p>
        ) : (
          <div className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {visible.map((race) => (
              <RaceCard key={race.id} race={race} now={now} onOpen={setOpen} />
            ))}
          </div>
        )}
      </main>

      {open ? <RaceMarkets race={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
};

export default GreyhoundBoard;
