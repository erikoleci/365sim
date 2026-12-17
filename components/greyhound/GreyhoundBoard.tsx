import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DogTrack, { dogProgress, makeProgressStore, RUN_OUT } from '../casino/DogTrack';
import StakeInput from '../casino/StakeInput';
import { casinoLiveDogsBet, casinoLiveDogsState, type LiveDogsState } from '../../services/api';

const cn = (...values: Array<string | false | null | undefined>) => values.filter(Boolean).join(' ');

const money = (value: number) => `${value.toFixed(2)} L`;

/**
 * Greyhound board.
 *
 * Everything comes from this site's own server: the race, the six traps and their prices, the
 * forecast matrix and the balance. `GET /casino/live-dogs/state` gives the current race, the
 * prices and how many seconds of betting are left; `POST /casino/live-dogs/bet` takes the stake
 * from the signed-in player's balance and pays winnings back into it. The race picture is the
 * local track video in `public/casino/dogs`, so nothing is loaded from an outside provider.
 */
const GreyhoundBoard: React.FC = () => {
  const [st, setSt] = useState<LiveDogsState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  const [draft, setDraft] = useState<Record<string, number>>({});
  const [chip, setChip] = useState(50);
  const [tab, setTab] = useState<'win' | 'fc'>('win');
  const [racing, setRacing] = useState(false);
  const [finished, setFinished] = useState<number[] | null>(null);
  const [msg, setMsg] = useState('Zgjidh qenin, pastaj vendos bastin');
  const [payout, setPayout] = useState<{ round: number; staked: number; paid: number } | null>(null);
  const [placing, setPlacing] = useState(false);

  const store = useRef(makeProgressStore()).current;
  const offset = useRef(0);
  const stRef = useRef<LiveDogsState | null>(null);
  const lastRound = useRef<number | null>(null);
  const racedFor = useRef<number | null>(null);
  const seenSettled = useRef<Set<number>>(new Set());
  const alive = useRef(true);
  const raf = useRef(0);

  // The race is drawn on the server, so the browser only places the dogs on the track: the order
  // is spread over realistic finishing times and each dog is eased past the line.
  const run = useCallback(
    (order: number[], startedAt: number) => {
      setRacing(true);
      setFinished(null);
      const finish = order.map((_, place) => 7 + place * 0.4);
      const times = Array(6).fill(0);
      order.forEach((id, place) => {
        times[id] = finish[place];
      });
      const wobble = Array.from({ length: 6 }, (_, i) => ({ a: 0.04 + ((i * 37) % 5) * 0.012, f: 2 + (i % 3), p: i * 1.3 }));

      const tick = () => {
        if (!alive.current) return;
        const seconds = Math.max(0, (Date.now() + offset.current - startedAt) / 1000);
        store.set(times.map((time, i) => dogProgress(seconds, time, wobble[i])));
        if (seconds >= finish[5] + RUN_OUT) {
          store.set(times.map((time, i) => dogProgress(finish[5] + RUN_OUT, time, wobble[i])));
          setFinished(order);
          setRacing(false);
          return;
        }
        raf.current = requestAnimationFrame(tick);
      };
      cancelAnimationFrame(raf.current);
      raf.current = requestAnimationFrame(tick);
    },
    [store],
  );

  const refresh = useCallback(async () => {
    try {
      const next = await casinoLiveDogsState();
      if (!alive.current) return;
      offset.current = next.serverNow - Date.now();
      stRef.current = next;
      setSt(next);
      setError(null);

      for (const record of next.settled) {
        if (seenSettled.current.has(record.round)) continue;
        seenSettled.current.add(record.round);
        setPayout({ round: record.round, staked: record.staked, paid: record.payout });
        setMsg(
          record.payout > 0
            ? `Gara #${record.round} u mbyll · fitoi ${money(record.payout)}`
            : `Gara #${record.round} u mbyll · pa fitim`,
        );
      }

      if (lastRound.current !== null && lastRound.current !== next.round) {
        setDraft({});
        setFinished(null);
        setPayout(null);
        store.set([0, 0, 0, 0, 0, 0]);
      }
      lastRound.current = next.round;

      if (next.phase === 'race' && next.order && racedFor.current !== next.round) {
        racedFor.current = next.round;
        const startAt = Math.floor(next.serverNow / next.cycleMs) * next.cycleMs + next.betMs;
        run(next.order, startAt);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      setError(/401|token|Unauthorized/i.test(message) ? 'auth' : message || 'Nuk u lidh me serverin');
    }
  }, [run, store]);

  useEffect(() => {
    alive.current = true;
    void refresh();
    const id = window.setInterval(() => void refresh(), 1500);
    return () => {
      alive.current = false;
      window.clearInterval(id);
      cancelAnimationFrame(raf.current);
    };
  }, [refresh]);

  // One local clock keeps the countdown in step with the server, without asking it again.
  useEffect(() => {
    const id = window.setInterval(() => {
      const current = stRef.current;
      if (!current) return;
      const elapsed = (Date.now() + offset.current) % current.cycleMs;
      setLeft(elapsed < current.betMs ? current.betMs - elapsed : current.cycleMs - elapsed);
    }, 200);
    return () => window.clearInterval(id);
  }, []);

  const betting = !!st && st.phase === 'betting' && (Date.now() + offset.current) % st.cycleMs < st.betMs;
  const runners = st?.runners ?? [];
  const total = Object.values(draft).reduce((sum, value) => sum + value, 0);
  const balance = st?.balance ?? 0;

  const add = (key: string) => {
    if (!betting) return;
    setDraft((current) => ({ ...current, [key]: Math.round(((current[key] || 0) + chip) * 100) / 100 }));
  };

  const place = async () => {
    if (!st || !betting || total <= 0 || placing) return;
    if (total > balance) {
      setMsg('Kredia nuk mjafton');
      return;
    }
    setPlacing(true);
    try {
      const result = await casinoLiveDogsBet(st.round, draft);
      setSt((current) => (current ? { ...current, balance: result.balance } : current));
      setDraft({});
      setMsg(`Basti u pranua · ${money(total)} në garën #${st.round}`);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Basti nuk u pranua');
    } finally {
      setPlacing(false);
    }
  };

  const winners = useMemo(() => st?.winners ?? [], [st]);
  const progress = st ? Math.min(1, left / (st.phase === 'betting' ? st.betMs : Math.max(1, st.cycleMs - st.betMs))) : 0;
  const leaderIndex = finished ? finished[0] : null;

  if (error === 'auth') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-brand-bg px-4">
        <div className="w-full max-w-sm rounded border border-brand-divider bg-brand-panel/70 p-5 text-center">
          <h1 className="text-base font-bold text-white">Greyhound</h1>
          <p className="mt-1.5 text-[11px] leading-relaxed text-brand-textMuted">
            Garat dhe kreditet janë të llogarisë tënde, prandaj duhet të hysh para se të luash.
          </p>
          <a
            href="/"
            className="mt-3 inline-block rounded bg-brand-yellow px-3 py-1.5 text-[11px] font-bold text-black transition-colors hover:bg-white"
          >
            Hyr në llogari
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-brand-bg pb-10 text-brand-text">
      <header className="border-b border-brand-divider bg-brand-panel/60">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
          <a href="/" className="text-[11px] font-bold uppercase tracking-wide text-brand-yellow hover:text-white">
            ← Kthehu
          </a>
          <h1 className="text-sm font-bold text-white">Greyhound · Garat me qen</h1>
          {st ? (
            <span className="flex items-center gap-1.5 text-[10px] text-brand-textMuted">
              <span className={cn('gh-live-dot', !betting && 'opacity-40')} />
              Gara <span className="font-mono tabular-nums text-brand-accent">#{st.round}</span> · 6 kasetë
            </span>
          ) : null}
          <span className="ml-auto rounded border border-brand-divider px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-brand-text">
            Kredia {money(balance)}
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-3 py-3">
        {error && error !== 'auth' ? (
          <p className="mb-2 rounded border border-red-500/40 bg-red-500/10 px-2 py-1.5 text-[10px] text-red-200">{error}</p>
        ) : null}

        <section className="rounded border border-brand-divider bg-brand-panel/50 p-2">
          <div className="flex items-center justify-between text-[10px] text-brand-textMuted">
            <span className="flex items-center gap-1.5">
              <span className={cn('gh-live-dot', !betting && 'opacity-40')} />
              {betting ? 'Bastet pranohen' : racing ? 'Në garë' : 'Përgatitja e garës'}
            </span>
            <span className="font-mono tabular-nums text-brand-text">
              {st ? (betting ? `${Math.ceil(left / 1000)}s deri në nisje` : 'Nisja u mbyll') : 'Duke u lidhur…'}
            </span>
          </div>
          <div className="mt-1 h-1 overflow-hidden rounded bg-black/40">
            <div
              className={cn('h-full', betting ? 'bg-brand-yellow' : 'bg-brand-accent')}
              style={{ width: `${progress * 100}%`, transition: 'width .2s linear' }}
            />
          </div>

          <div className="mt-2 overflow-hidden rounded border border-brand-divider">
            <DogTrack dogs={runners} store={store} running={racing} finishOrder={finished} />
          </div>

          <div className="mt-1.5 flex min-h-[20px] items-center gap-1">
            {winners.map((index, i) => (
              <span
                key={`${index}-${i}`}
                className="flex h-5 w-5 items-center justify-center rounded text-[10px] font-black text-black"
                style={{ background: runners[index]?.color ?? '#888' }}
                title={`Fituesi i garës së mëparshme · Nr. ${runners[index]?.trap ?? index + 1}`}
              >
                {runners[index]?.trap ?? index + 1}
              </span>
            ))}
            <span className="ml-auto font-mono text-[9px] text-brand-textMuted">Rezultatet e fundit</span>
          </div>

          <p className="mt-1 min-h-[16px] text-center text-[11px] text-brand-text">
            {leaderIndex !== null ? (
              <>
                Fitoi <span className="font-bold text-brand-accent">Nr. {runners[leaderIndex]?.trap ?? leaderIndex + 1}</span>{' '}
                · {runners[leaderIndex]?.name ?? '—'}
                {payout ? (
                  <span className="ml-1 text-brand-yellow">
                    · {payout.paid > 0 ? `paguar ${money(payout.paid)}` : 'pa fitim'}
                  </span>
                ) : null}
              </>
            ) : (
              msg
            )}
          </p>
        </section>

        <div className="mt-2 grid grid-cols-2 gap-1 rounded border border-brand-divider bg-black/30 p-1">
          {(
            [
              ['win', 'Fitues'],
              ['fc', 'Kombinim 1º–2º'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={cn(
                'h-7 rounded text-[11px] font-bold transition-colors',
                tab === key ? 'bg-brand-yellow text-black' : 'text-brand-textMuted hover:text-white',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'fc' && st?.forecast ? (
          <div className="mt-1.5 overflow-x-auto rounded border border-brand-divider bg-black/25 p-1.5">
            <div className="grid min-w-[320px] gap-[3px]" style={{ gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }}>
              <div className="flex items-end justify-center text-center text-[9px] font-bold leading-tight text-brand-textMuted">
                1º ↓<br />2º →
              </div>
              {runners.map((runner) => (
                <div
                  key={`h-${runner.id}`}
                  className="flex h-6 items-center justify-center rounded text-[10px] font-black"
                  style={{ background: runner.color, color: runner.color === '#f1f5f9' || runner.color === '#eab308' ? '#111' : '#fff' }}
                >
                  {runner.trap}
                </div>
              ))}
              {runners.map((first) => (
                <React.Fragment key={`r-${first.id}`}>
                  <div
                    className="flex h-8 items-center justify-center rounded text-[10px] font-black"
                    style={{ background: first.color, color: first.color === '#f1f5f9' || first.color === '#eab308' ? '#111' : '#fff' }}
                  >
                    {first.trap}
                  </div>
                  {runners.map((second) => {
                    if (first.id === second.id) return <div key={`${first.id}-${second.id}`} className="h-8 rounded bg-white/5" />;
                    const key = `F${first.id}-${second.id}`;
                    const chosen = (st.myBets[key] || 0) + (draft[key] || 0);
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={!betting}
                        onClick={() => add(key)}
                        className={cn(
                          'relative h-8 rounded border text-[11px] font-bold tabular-nums transition-colors',
                          chosen
                            ? 'border-brand-yellow bg-brand-yellow/20 text-brand-yellow'
                            : 'border-brand-divider bg-white/90 text-black hover:bg-brand-yellow/80',
                          !betting && 'opacity-70',
                        )}
                      >
                        {(st.forecast?.[first.id]?.[second.id] ?? 0).toFixed(2)}
                        {chosen > 0 ? (
                          <span className="absolute -right-0.5 -top-1 min-w-[16px] rounded-full bg-brand-accent px-0.5 text-[9px] font-black text-black">
                            {chosen}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </React.Fragment>
              ))}
            </div>
            <p className="mt-1 text-center text-[9px] text-brand-textMuted">Zgjidh 1º dhe 2º saktësisht · paguan kuota në kuti</p>
          </div>
        ) : (
          <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {runners.map((runner) => {
              const chosen = (st?.myBets[runner.id] || 0) + (draft[runner.id] || 0);
              return (
                <button
                  key={runner.id}
                  type="button"
                  disabled={!betting}
                  onClick={() => add(String(runner.id))}
                  className={cn(
                    'relative rounded border-2 p-2 text-left transition-colors',
                    chosen ? 'border-brand-yellow bg-brand-yellow/10' : 'border-brand-divider bg-black/30 hover:bg-black/50',
                    !betting && 'opacity-70',
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-black"
                      style={{ background: runner.color, color: runner.color === '#f1f5f9' || runner.color === '#eab308' ? '#111' : '#fff' }}
                    >
                      {runner.trap}
                    </span>
                    <span className="truncate text-[11px] font-bold text-brand-text">{runner.name}</span>
                  </div>
                  <div className="mt-0.5 font-mono text-base font-black tabular-nums text-brand-yellow">
                    {runner.odds.toFixed(2)}
                  </div>
                  {chosen > 0 ? (
                    <span className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-brand-accent px-1 text-[9px] font-black text-black">
                      {chosen}
                    </span>
                  ) : null}
                </button>
              );
            })}
            {runners.length === 0 && !error ? (
              <p className="col-span-2 py-4 text-center text-[11px] text-brand-textMuted sm:col-span-3">Duke lexuar garën…</p>
            ) : null}
          </div>
        )}

        <div className="mt-2">
          <StakeInput
            value={chip}
            onChange={setChip}
            min={1}
            max={100000000}
            presets={[10, 50, 100, 500, 1000]}
            unit="L"
            balance={balance}
            disabled={!betting}
          />
        </div>

        <div className="mt-2 flex gap-2">
          <button
            type="button"
            disabled={!betting || total === 0}
            onClick={() => setDraft({})}
            className="rounded border border-brand-divider px-3 text-[11px] text-brand-textMuted transition-colors hover:text-white disabled:opacity-40"
          >
            Pastro
          </button>
          <button
            type="button"
            onClick={place}
            disabled={!betting || total === 0 || total > balance || placing}
            className="flex-1 rounded bg-gradient-to-b from-green-400 to-green-700 py-2.5 text-[13px] font-black text-white disabled:opacity-50"
          >
            {total > 0 ? `VENDOS BASTIN · ${money(total)}` : 'ZGJIDH NJË KUTI'}
          </button>
        </div>

        <p className="mt-1.5 text-center text-[10px] text-brand-textMuted">
          Kredia e llogarisë:{' '}
          <b className="font-mono tabular-nums text-brand-text">{money(balance)}</b> · garat dhe kuotat vijnë nga
          serveri i faqes
        </p>
      </main>
    </div>
  );
};

export default GreyhoundBoard;
