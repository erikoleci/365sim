import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DogTrack, { dogProgress, makeProgressStore, RUN_OUT } from '../casino/DogTrack';
import { casinoLiveDogsBet, casinoLiveDogsState, type LiveDogsState } from '../../services/api';

const cn = (...values: Array<string | false | null | undefined>) => values.filter(Boolean).join(' ');

const money = (value: number) => value.toFixed(2);

const clockLabel = (ms: number) => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

const timeLabel = (stamp: number) =>
  new Intl.DateTimeFormat('sq-AL', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(stamp));

/** One line in the ticket table. */
interface Ticket {
  id: string;
  round: number;
  label: string;
  trap?: number;
  combo?: { first: number; second: number };
  key: string;
  amount: number;
  odds: number;
  time: number;
  status: 'open' | 'won' | 'lost';
  profit: number;
}

const BET_CHIPS = [50, 100, 200];

/**
 * Greyhound board, shaped like the shop terminal: the race and its tickets on the left, the six
 * traps with their prices and the forecast grid in the middle, the bet slip with chips and keypad
 * on the right. Race, prices, results and money all come from this site's own server.
 */
const ServerRaceTerminal: React.FC = () => {
  const [st, setSt] = useState<LiveDogsState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  const [draft, setDraft] = useState<Record<string, number>>({});
  const [chip, setChip] = useState(50);
  const [typed, setTyped] = useState('');
  const [tab, setTab] = useState<'tickets' | 'results'>('tickets');
  const [rules, setRules] = useState(false);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [msg, setMsg] = useState('Zgjidh një kasetë dhe vendos shumën');
  const [placing, setPlacing] = useState(false);
  const [racing, setRacing] = useState(false);
  const [finished, setFinished] = useState<number[] | null>(null);

  const store = useRef(makeProgressStore()).current;
  const offset = useRef(0);
  const stRef = useRef<LiveDogsState | null>(null);
  const lastRound = useRef<number | null>(null);
  const racedFor = useRef<number | null>(null);
  const seenSettled = useRef<Set<number>>(new Set());
  const alive = useRef(true);
  const raf = useRef(0);

  // The order is drawn on the server; the browser only spreads it over realistic finishing times.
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
        const order = record.order;
        setTickets((current) =>
          current.map((ticket) => {
            if (ticket.round !== record.round || ticket.status !== 'open') return ticket;
            const won = ticket.combo
              ? order[0] === ticket.combo.first && order[1] === ticket.combo.second
              : order[0] === Number(ticket.key);
            const profit = won ? Math.round(ticket.amount * ticket.odds * 100) / 100 : 0;
            return { ...ticket, status: won ? 'won' : 'lost', profit };
          }),
        );
      }

      if (lastRound.current !== null && lastRound.current !== next.round) {
        setDraft({});
        setFinished(null);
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

  // One local clock keeps the countdown in step with the server.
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
  const stake = chip || Number(typed) || 0;
  const total = Object.values(draft).reduce((sum, value) => sum + value, 0);
  const balance = st?.balance ?? 0;
  const openCount = Object.keys(draft).length;
  const myBets = st?.myBets ?? {};

  const labelFor = (key: string) => {
    const combo = /^F(\d+)-(\d+)$/.exec(key);
    if (combo) {
      const first = runners[Number(combo[1])];
      const second = runners[Number(combo[2])];
      return `Kombinim ${first?.trap ?? '-'}-${second?.trap ?? '-'}`;
    }
    const runner = runners.find((entry) => String(entry.id) === key);
    return runner ? `Nr. ${runner.trap} ${runner.name}` : key;
  };

  const add = (key: string) => {
    if (!betting || stake <= 0) return;
    setDraft((current) => ({ ...current, [key]: Math.round(((current[key] || 0) + stake) * 100) / 100 }));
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
      const placedAt = Date.now();
      const next: Ticket[] = Object.entries(draft).map(([key, amount], index) => {
        const combo = /^F(\d+)-(\d+)$/.exec(key);
        const odds = combo
          ? st.forecast?.[Number(combo[1])]?.[Number(combo[2])] ?? 0
          : runners.find((entry) => String(entry.id) === key)?.odds ?? 0;
        return {
          id: `${st.round}-${index}-${key}`,
          round: st.round,
          label: labelFor(key),
          trap: combo ? undefined : runners.find((entry) => String(entry.id) === key)?.trap,
          combo: combo ? { first: Number(combo[1]), second: Number(combo[2]) } : undefined,
          key,
          amount,
          odds,
          time: placedAt,
          status: 'open',
          profit: 0,
        };
      });
      setTickets((current) => [...next, ...current].slice(0, 60));
      setSt((current) => (current ? { ...current, balance: result.balance } : current));
      setDraft({});
      setMsg(`Basti u pranua · ${money(total)} L në garën #${st.round}`);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Basti nuk u pranua');
    } finally {
      setPlacing(false);
    }
  };

  const results = useMemo(
    () => (st?.winners ?? []).map((index, i) => ({ index, race: st?.round ?? 0, runner: runners[index] })),
    [st?.winners, st?.round, runners],
  );

  if (error === 'auth') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-brand-bg px-4">
        <div className="w-full max-w-sm rounded border border-brand-divider bg-brand-panel/70 p-5 text-center">
          <h1 className="text-base font-bold text-white">Greyhound Race</h1>
          <p className="mt-1.5 text-[11px] leading-relaxed text-brand-textMuted">
            Garat dhe kreditet janë të llogarisë tënde, prandaj duhet të hysh para se të luash.
          </p>
          <a
            href="/"
            className="mt-3 inline-block rounded bg-orange-500 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-orange-400"
          >
            Hyr në llogari
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#333333] pb-6 text-brand-text">
      <header className="border-b border-brand-divider bg-[#3b3b3b]">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1.5">
          <a
            href="/"
            className="rounded border border-brand-divider px-2 py-0.5 text-[11px] font-bold text-brand-textMuted hover:text-white"
          >
            ← Kthehu
          </a>
          <h1 className="text-[13px] font-bold text-white">Greyhound Race</h1>
          <button
            type="button"
            onClick={() => setRules(true)}
            className="rounded border border-brand-divider px-2 py-0.5 text-[10px] text-brand-textMuted hover:text-white"
          >
            Rregullat
          </button>
          <div className="ml-auto flex items-center gap-2">
            <div className="rounded border border-brand-divider bg-black/30 px-2 py-0.5 text-right">
              <p className="text-[8px] uppercase leading-none tracking-wide text-brand-textMuted">Shuma</p>
              <p className="font-mono text-[11px] font-bold leading-tight tabular-nums text-white">{money(total)}</p>
            </div>
            <div className="rounded border border-brand-divider bg-black/30 px-2 py-0.5 text-right">
              <p className="text-[8px] uppercase leading-none tracking-wide text-brand-textMuted">Kredit</p>
              <p className="font-mono text-[11px] font-bold leading-tight tabular-nums text-orange-400">{money(balance)} Lek</p>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-[1400px] gap-2 px-2 py-2 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_250px]">
        {/* ---- left: race picture + tickets ---- */}
        <section className="min-w-0">
          {error && error !== 'auth' ? (
            <p className="mb-1.5 rounded border border-red-500/40 bg-red-500/10 px-2 py-1 text-[10px] text-red-200">{error}</p>
          ) : null}

          <div className="overflow-hidden rounded border border-brand-divider bg-black">
            <div className="flex items-center gap-2 bg-orange-600 px-2 py-1">
              <span className="text-[10px] font-bold text-white">
                Gara #{st?.round ?? '…'}
              </span>
              <span className="ml-auto font-mono text-[10px] tabular-nums text-white/90">
                {betting ? 'Bastet pranohen' : racing ? 'Në garë' : 'Përgatitja'}
              </span>
            </div>
            <div className="relative">
              <DogTrack dogs={runners} store={store} running={racing} finishOrder={finished} />
              {!racing ? (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <p className="font-mono text-3xl font-black tabular-nums text-white drop-shadow-[0_2px_6px_#000]">
                    {clockLabel(left)}
                  </p>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-white/80 drop-shadow-[0_2px_6px_#000]">
                    Gara e ardhshme
                  </p>
                </div>
              ) : null}
            </div>
            <p className="border-t border-brand-divider px-2 py-0.5 text-[8px] leading-tight text-brand-textMuted">
              Video e pistës së vetë faqes · kuotat dhe renditja nga serveri yt (nuk merren nga ofruesi i jashtëm)
            </p>
          </div>

          <div className="mt-1.5 flex gap-1">
            {(
              [
                ['tickets', 'Biletat'],
                ['results', 'Rezultatet'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={cn(
                  'h-7 flex-1 rounded-t text-[11px] font-bold transition-colors',
                  tab === key ? 'bg-orange-600 text-white' : 'bg-black/30 text-brand-textMuted hover:text-white',
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="overflow-hidden rounded-b border border-brand-divider bg-brand-panel/60">
            {tab === 'tickets' ? (
              <div className="max-h-[46vh] overflow-y-auto">
                <table className="w-full border-collapse text-[10px]">
                  <thead className="sticky top-0 bg-[#3b3b3b] text-brand-textMuted">
                    <tr>
                      {['Gara', 'Bileta', 'Ora', 'Shuma', 'Statusi', 'Fitimi'].map((head) => (
                        <th key={head} className="border-b border-brand-divider px-1.5 py-1 text-left font-normal uppercase tracking-wide">
                          {head}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {tickets.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-2 py-4 text-center text-brand-textMuted">
                          Asnjë biletë
                        </td>
                      </tr>
                    ) : (
                      tickets.map((ticket) => (
                        <tr key={ticket.id} className="border-b border-brand-divider/50 last:border-b-0">
                          <td className="px-1.5 py-1 font-mono text-brand-textMuted">#{ticket.round}</td>
                          <td className="max-w-[150px] truncate px-1.5 py-1 text-brand-text">{ticket.label}</td>
                          <td className="px-1.5 py-1 font-mono text-brand-textMuted">{timeLabel(ticket.time)}</td>
                          <td className="px-1.5 py-1 text-right font-mono tabular-nums text-brand-text">{money(ticket.amount)}</td>
                          <td className="px-1.5 py-1">
                            <span
                              className={cn(
                                'rounded px-1 py-0.5 text-[9px] font-bold uppercase',
                                ticket.status === 'won'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : ticket.status === 'lost'
                                    ? 'bg-red-500/20 text-red-300'
                                    : 'bg-orange-500/20 text-orange-300',
                              )}
                            >
                              {ticket.status === 'won' ? 'Fitoi' : ticket.status === 'lost' ? 'Humbi' : 'Hapur'}
                            </span>
                          </td>
                          <td
                            className={cn(
                              'px-1.5 py-1 text-right font-mono tabular-nums',
                              ticket.profit > 0 ? 'text-emerald-300' : 'text-brand-textMuted',
                            )}
                          >
                            {ticket.profit > 0 ? `+${money(ticket.profit)}` : '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="max-h-[46vh] overflow-y-auto p-1.5">
                <p className="mb-1 text-[9px] uppercase tracking-wide text-brand-textMuted">Fituesit e raundeve të fundit</p>
                <div className="flex flex-wrap gap-1">
                  {results.length === 0 ? <p className="px-1 py-2 text-[10px] text-brand-textMuted">Nuk ka rezultate ende.</p> : null}
                  {results.map((row, i) => (
                    <span key={`${row.index}-${i}`} className="flex items-center gap-1 rounded bg-black/30 px-1.5 py-0.5">
                      <span
                        className="flex h-4 w-4 items-center justify-center rounded text-[9px] font-black"
                        style={{
                          background: row.runner?.color ?? '#888',
                          color: row.runner?.color === '#f1f5f9' || row.runner?.color === '#eab308' ? '#111' : '#fff',
                        }}
                      >
                        {row.runner?.trap ?? row.index + 1}
                      </span>
                      <span className="text-[10px] text-brand-text">{row.runner?.name ?? '—'}</span>
                      <span className="font-mono text-[9px] text-brand-textMuted">#{row.race - i}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
          <p className="mt-1 min-h-[14px] text-[10px] text-brand-textMuted">{msg}</p>
        </section>

        {/* ---- middle: traps + combinations ---- */}
        <section className="min-w-0">
          <div className="rounded border border-brand-divider bg-brand-panel/60 p-1.5">
            <p className="mb-1 text-[9px] uppercase tracking-wide text-brand-textMuted">Fitues · 6 kasetë</p>
            <div className="grid gap-1">
              {runners.map((runner) => {
                const key = String(runner.id);
                const chosen = (myBets[key] || 0) + (draft[key] || 0);
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={!betting}
                    onClick={() => add(key)}
                    className={cn(
                      'relative flex items-center gap-2 rounded border px-1.5 py-1 text-left transition-colors',
                      chosen ? 'border-orange-500 bg-orange-500/15' : 'border-brand-divider bg-black/25 hover:bg-black/45',
                      !betting && 'opacity-70',
                    )}
                  >
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[11px] font-black"
                      style={{
                        background: runner.color,
                        color: runner.color === '#f1f5f9' || runner.color === '#eab308' ? '#111' : '#fff',
                      }}
                    >
                      {runner.trap}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[11px] text-brand-text">{runner.name}</span>
                    <span className="rounded bg-orange-600 px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums text-white">
                      {runner.odds.toFixed(2)}
                    </span>
                    {chosen > 0 ? (
                      <span className="absolute -right-1 -top-1 min-w-[16px] rounded-full bg-orange-400 px-1 text-[9px] font-black text-black">
                        {chosen}
                      </span>
                    ) : null}
                  </button>
                );
              })}
              {runners.length === 0 && !error ? (
                <p className="py-3 text-center text-[11px] text-brand-textMuted">Duke lexuar garën…</p>
              ) : null}
            </div>
          </div>

          {st?.forecast ? (
            <div className="mt-1.5 overflow-hidden rounded border border-brand-divider bg-brand-panel/60">
              <p className="bg-orange-600 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-white">Kombinime</p>
              <div className="overflow-x-auto p-1.5">
                <div className="grid min-w-[300px] gap-[2px]" style={{ gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }}>
                  <div className="flex items-end justify-center text-center text-[8px] font-bold leading-tight text-brand-textMuted">
                    1º ↓<br />2º →
                  </div>
                  {runners.map((runner) => (
                    <div
                      key={`head-${runner.id}`}
                      className="flex h-5 items-center justify-center rounded text-[10px] font-black"
                      style={{
                        background: runner.color,
                        color: runner.color === '#f1f5f9' || runner.color === '#eab308' ? '#111' : '#fff',
                      }}
                    >
                      {runner.trap}
                    </div>
                  ))}
                  {runners.map((first) => (
                    <React.Fragment key={`row-${first.id}`}>
                      <div
                        className="flex h-7 items-center justify-center rounded text-[10px] font-black"
                        style={{
                          background: first.color,
                          color: first.color === '#f1f5f9' || first.color === '#eab308' ? '#111' : '#fff',
                        }}
                      >
                        {first.trap}
                      </div>
                      {runners.map((second) => {
                        if (first.id === second.id) return <div key={`${first.id}-${second.id}`} className="h-7 rounded bg-white/5" />;
                        const key = `F${first.id}-${second.id}`;
                        const chosen = (myBets[key] || 0) + (draft[key] || 0);
                        return (
                          <button
                            key={key}
                            type="button"
                            disabled={!betting}
                            onClick={() => add(key)}
                            className={cn(
                              'relative h-7 rounded border text-[10px] font-bold tabular-nums transition-colors',
                              chosen
                                ? 'border-orange-400 bg-orange-500/30 text-orange-100'
                                : 'border-brand-divider bg-white/90 text-black hover:bg-orange-200',
                              !betting && 'opacity-70',
                            )}
                          >
                            {(st.forecast?.[first.id]?.[second.id] ?? 0).toFixed(2)}
                            {chosen > 0 ? (
                              <span className="absolute -right-0.5 -top-1 min-w-[14px] rounded-full bg-orange-400 px-0.5 text-[8px] font-black text-black">
                                {chosen}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </section>

        {/* ---- right: bet slip ---- */}
        <aside className="min-w-0 rounded border border-brand-divider bg-brand-panel/60">
          <div className="flex items-center bg-orange-600 px-2 py-1">
            <p className="text-[11px] font-bold text-white">Skedina ({openCount})</p>
            <button
              type="button"
              onClick={() => setDraft({})}
              className="ml-auto h-4 w-4 rounded text-[11px] leading-none text-white/80 hover:text-white"
              aria-label="Pastro skedinën"
            >
              ×
            </button>
          </div>

          <div className="max-h-32 overflow-y-auto px-1 py-1">
            {openCount === 0 ? (
              <p className="px-1 py-3 text-center text-[10px] text-brand-textMuted">Skedina është bosh</p>
            ) : (
              Object.entries(draft).map(([key, amount]) => (
                <div key={key} className="flex items-center gap-1 border-b border-brand-divider/50 px-1 py-0.5 last:border-b-0">
                  <span className="min-w-0 flex-1 truncate text-[10px] text-brand-text">{labelFor(key)}</span>
                  <span className="font-mono text-[10px] tabular-nums text-brand-text">{money(amount)}</span>
                  <button
                    type="button"
                    onClick={() => setDraft((current) => {
                      const next = { ...current };
                      delete next[key];
                      return next;
                    })}
                    className="text-[11px] leading-none text-brand-textMuted hover:text-red-300"
                    aria-label={`Hiq ${labelFor(key)}`}
                  >
                    ×
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="border-t border-brand-divider p-1.5">
            <div className="flex justify-center gap-2">
              {BET_CHIPS.map((value) => {
                const style =
                  value === 50
                    ? 'from-emerald-400 to-emerald-700'
                    : value === 100
                      ? 'from-sky-400 to-sky-700'
                      : 'from-red-400 to-red-700';
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => {
                      setChip(value);
                      setTyped('');
                    }}
                    className={cn(
                      'h-11 w-11 rounded-full bg-gradient-to-b text-[11px] font-black text-white shadow ring-2',
                      style,
                      chip === value && !typed ? 'ring-orange-400' : 'ring-black/40',
                    )}
                  >
                    {value}
                  </button>
                );
              })}
            </div>

            <div className="mt-1.5 rounded border border-brand-divider bg-black/40 px-2 py-1">
              <p className="text-[8px] uppercase tracking-wide text-brand-textMuted">Shuma për bast</p>
              <p className="text-right font-mono text-sm font-bold tabular-nums text-white">{money(stake)}</p>
            </div>

            <div className="mt-1.5 grid grid-cols-3 gap-1">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                <button
                  key={digit}
                  type="button"
                  onClick={() => setTyped((current) => (current + digit).slice(0, 9))}
                  className="h-7 rounded border border-brand-divider bg-black/30 font-mono text-[11px] text-brand-text hover:bg-black/60"
                >
                  {digit}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setTyped('')}
                className="h-7 rounded border border-brand-divider bg-black/30 text-[10px] text-brand-textMuted hover:text-white"
              >
                C
              </button>
              <button
                type="button"
                onClick={() => setTyped((current) => (current + '0').slice(0, 9))}
                className="h-7 rounded border border-brand-divider bg-black/30 font-mono text-[11px] text-brand-text hover:bg-black/60"
              >
                0
              </button>
              <button
                type="button"
                onClick={() => setTyped((current) => current.slice(0, -1))}
                className="h-7 rounded border border-brand-divider bg-black/30 text-[11px] text-brand-textMuted hover:text-white"
                aria-label="Fshi një shifër"
              >
                ⌫
              </button>
            </div>

            <button
              type="button"
              onClick={place}
              disabled={!betting || total === 0 || total > balance || placing}
              className="mt-1.5 w-full rounded bg-orange-600 py-2 text-[13px] font-black uppercase text-white transition-colors hover:bg-orange-500 disabled:opacity-45"
            >
              Vendos
            </button>
            <p className="mt-1 text-center text-[9px] text-brand-textMuted">
              {betting ? `Mbyllet në ${clockLabel(left)}` : 'Bastet janë mbyllur'}
            </p>
          </div>
        </aside>
      </main>

      {rules ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Rregullat"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setRules(false)}
        >
          <div
            className="w-full max-w-sm rounded border border-brand-divider bg-brand-panel p-3"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 className="text-sm font-bold text-white">Rregullat</h3>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[10px] leading-relaxed text-brand-textMuted">
              <li>Çdo garë zgjat 40 sekonda; bastet pranohen 25 sekondat e para.</li>
              <li>Fituesi dhe renditja tërhiqen nga serveri, i njëjti për të gjithë lojtarët.</li>
              <li>Basti zbret nga kredia e llogarisë tënde; pagesa kthehet në të njëjtën kredit.</li>
              <li>Kombinimi paguan vetëm kur 1º dhe 2º janë saktësisht ata të zgjedhur.</li>
            </ul>
            <button
              type="button"
              onClick={() => setRules(false)}
              className="mt-3 w-full rounded bg-orange-600 py-1.5 text-[11px] font-bold text-white hover:bg-orange-500"
            >
              Mbyll
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default ServerRaceTerminal;
