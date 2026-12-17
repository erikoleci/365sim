import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  clearConfig,
  feedReady,
  loadRaces,
  readConfig,
  saveConfig,
  type FeedConfig,
  type FeedRace,
  type FeedRunner,
} from '../../utils/greyhound/feed';

const cn = (...values: Array<string | false | null | undefined>) => values.filter(Boolean).join(' ');

/** Trap colours, the six a race card is read in. */
const TRAP_STYLE: Record<number, { bg: string; text: string; label: string }> = {
  1: { bg: '#e0342c', text: '#ffffff', label: 'Kuq' },
  2: { bg: '#1f5fd0', text: '#ffffff', label: 'Blu' },
  3: { bg: '#f4f4f4', text: '#111111', label: 'Bardhë' },
  4: { bg: '#16181c', text: '#ffffff', label: 'Zi' },
  5: { bg: '#f08c1a', text: '#111111', label: 'Portokalli' },
  6: { bg: '#3b3f46', text: '#ffffff', label: 'Shirit' },
};

const styleOf = (trap: number) => TRAP_STYLE[trap] ?? TRAP_STYLE[6];

const clockLabel = (ms: number) => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

const timeLabel = (stamp: number) =>
  new Intl.DateTimeFormat('sq-AL', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(stamp));

const TrapBadge: React.FC<{ trap: number; size?: 'sm' | 'md' }> = ({ trap, size = 'md' }) => {
  const style = styleOf(trap);
  return (
    <span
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

const RunnerLine: React.FC<{ runner: FeedRunner; place?: number }> = ({ runner, place }) => (
  <div className="flex items-center gap-2 border-b border-brand-divider/50 px-1.5 py-1 last:border-b-0">
    <TrapBadge trap={runner.trap} size="sm" />
    <span className="min-w-0 flex-1 truncate text-[11px] text-brand-text">{runner.name}</span>
    {runner.form ? <span className="font-mono text-[9px] text-brand-textMuted">{runner.form}</span> : null}
    <span className="rounded bg-orange-600 px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums text-white">
      {runner.odds.toFixed(2)}
    </span>
    {place ? <span className="w-6 text-right font-mono text-[9px] text-brand-accent">{place}º</span> : null}
  </div>
);

/**
 * Races read from a feed captured in the browser's Network tab.
 *
 * The page shows exactly what that endpoint returns: the stream you are allowed to display, the
 * race number and off time, all six traps with their prices, the forecast grid and, when the feed
 * carries it, the finishing order. Nothing is invented — if the feed does not send a price, the
 * cell stays empty instead of being filled with a made-up number.
 */
const FeedRaceTerminal: React.FC = () => {
  const [config, setConfig] = useState<FeedConfig>(readConfig);
  const [draft, setDraft] = useState<FeedConfig>(config);
  const [open, setOpen] = useState(!feedReady(config));
  const [races, setRaces] = useState<FeedRace[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const pull = useCallback(
    async (signal?: AbortSignal) => {
      if (!feedReady(config)) return;
      setLoading(true);
      try {
        const next = await loadRaces(config, signal);
        setRaces(next);
        setError(null);
        setSelectedKey((current) => (current && next.some((race) => race.key === current) ? current : next[0]?.key ?? null));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Feed-i nuk u lexua');
      } finally {
        setLoading(false);
      }
    },
    [config],
  );

  useEffect(() => {
    const controller = new AbortController();
    void pull(controller.signal);
    const id = window.setInterval(() => void pull(), 10000);
    return () => {
      controller.abort();
      window.clearInterval(id);
    };
  }, [pull]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const selected = useMemo(
    () => races.find((race) => race.key === selectedKey) ?? races[0] ?? null,
    [races, selectedKey],
  );

  const apply = () => {
    const next: FeedConfig = {
      url: draft.url.trim(),
      headerName: draft.headerName.trim(),
      headerValue: draft.headerValue.trim(),
      streamUrl: draft.streamUrl.trim(),
    };
    saveConfig(next);
    setConfig(next);
    setOpen(false);
    setRaces([]);
    setSelectedKey(null);
  };

  const countdown = selected ? selected.startsAt - now : 0;
  const stream = config.streamUrl || '/casino/dogs/track-s.mp4';

  return (
    <div className="mx-auto grid max-w-[1400px] gap-2 px-2 py-2 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_250px]">
      {/* ---- settings ---- */}
      {open ? (
        <section className="rounded border border-brand-divider bg-brand-panel/70 p-2 lg:col-span-3">
          <p className="text-[11px] font-bold text-white">Feed-i i garave</p>
          <p className="mt-0.5 text-[10px] leading-relaxed text-brand-textMuted">
            Hap faqen e garave → DevTools → Network → Fetch/XHR → kliko një garë, pastaj kopjo URL-në e kërkesës që
            kthen JSON-in me kasetat dhe kuotat. Nëse serveri kërkon token, vendose edhe header-in.
          </p>
          <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
            <label className="grid gap-0.5">
              <span className="text-[9px] uppercase tracking-wide text-brand-textMuted">URL e feed-it (JSON)</span>
              <input
                value={draft.url}
                onChange={(event) => setDraft({ ...draft, url: event.target.value })}
                placeholder="https://.../api/races"
                className="h-7 rounded border border-brand-divider bg-black/40 px-2 text-[11px] text-brand-text outline-none focus:border-orange-500"
              />
            </label>
            <label className="grid gap-0.5">
              <span className="text-[9px] uppercase tracking-wide text-brand-textMuted">Video / stream (m3u8, mp4, iframe)</span>
              <input
                value={draft.streamUrl}
                onChange={(event) => setDraft({ ...draft, streamUrl: event.target.value })}
                placeholder="https://.../stream.m3u8"
                className="h-7 rounded border border-brand-divider bg-black/40 px-2 text-[11px] text-brand-text outline-none focus:border-orange-500"
              />
            </label>
            <label className="grid gap-0.5">
              <span className="text-[9px] uppercase tracking-wide text-brand-textMuted">Header (opsional)</span>
              <input
                value={draft.headerName}
                onChange={(event) => setDraft({ ...draft, headerName: event.target.value })}
                placeholder="Authorization"
                className="h-7 rounded border border-brand-divider bg-black/40 px-2 text-[11px] text-brand-text outline-none focus:border-orange-500"
              />
            </label>
            <label className="grid gap-0.5">
              <span className="text-[9px] uppercase tracking-wide text-brand-textMuted">Vlera e header-it</span>
              <input
                value={draft.headerValue}
                onChange={(event) => setDraft({ ...draft, headerValue: event.target.value })}
                placeholder="Bearer ... / cookie"
                className="h-7 rounded border border-brand-divider bg-black/40 px-2 text-[11px] text-brand-text outline-none focus:border-orange-500"
              />
            </label>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={apply}
              className="rounded bg-orange-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-orange-500"
            >
              Lidh feed-in
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded border border-brand-divider px-3 py-1 text-[11px] text-brand-textMuted hover:text-white"
            >
              Mbyll
            </button>
            {feedReady(config) ? (
              <button
                type="button"
                onClick={() => {
                  clearConfig();
                  setConfig({ url: '', headerName: '', headerValue: '', streamUrl: '' });
                  setDraft({ url: '', headerName: '', headerValue: '', streamUrl: '' });
                  setRaces([]);
                }}
                className="ml-auto rounded border border-red-500/40 px-3 py-1 text-[11px] text-red-300 hover:text-red-200"
              >
                Fshi feed-in
              </button>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* ---- left: stream + race card ---- */}
      <section className="min-w-0">
        <div className="overflow-hidden rounded border border-brand-divider bg-black">
          <div className="flex items-center gap-2 bg-orange-600 px-2 py-1">
            <span className="text-[10px] font-bold text-white">
              Gara {selected ? `#${selected.label}` : '—'} {selected ? `· ${selected.track}` : ''}
            </span>
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="ml-auto rounded border border-white/40 px-1.5 py-0.5 text-[9px] text-white/90 hover:bg-white/15"
            >
              Feed
            </button>
            <span className="font-mono text-[10px] tabular-nums text-white/90">
              {countdown > 0 ? `Nis për ${clockLabel(countdown)}` : 'Në garë'}
            </span>
          </div>
          <div className="relative" style={{ aspectRatio: '16/9' }}>
            <video
              key={stream}
              src={stream}
              className="h-full w-full object-cover"
              poster="/casino/dogs/track-s-poster.jpg"
              muted
              loop
              playsInline
              autoPlay
              preload="auto"
              controls={false}
            />
            {countdown > 0 ? (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <p className="font-mono text-3xl font-black tabular-nums text-white drop-shadow-[0_2px_6px_#000]">
                  {clockLabel(countdown)}
                </p>
                <p className="text-[10px] font-bold uppercase tracking-widest text-white/80 drop-shadow-[0_2px_6px_#000]">
                  Gara e ardhshme
                </p>
              </div>
            ) : null}
          </div>
          <p className="border-t border-brand-divider px-2 py-0.5 text-[8px] leading-tight text-brand-textMuted">
            {selected
              ? `${selected.track} · ${selected.distance}m · ${selected.grade} · nis ${timeLabel(selected.startsAt)} · feed: ${selected.sourceHost}`
              : 'Vendos URL-në e feed-it që kape në Network'}
          </p>
        </div>

        {error && !open ? (
          <p className="mt-1.5 rounded border border-red-500/40 bg-red-500/10 px-2 py-1 text-[10px] text-red-200">{error}</p>
        ) : null}
        {!feedReady(config) && !open ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="mt-1.5 w-full rounded border border-dashed border-orange-500/60 px-2 py-2 text-[11px] text-orange-300 hover:bg-orange-500/10"
          >
            Vendos feed-in dhe streamin
          </button>
        ) : null}

        <div className="mt-1.5 overflow-hidden rounded border border-brand-divider bg-brand-panel/60">
          <p className="bg-orange-600 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-white">
            Kasetat {selected ? `· ${selected.label}` : ''}
          </p>
          <div className="max-h-[38vh] overflow-y-auto">
            {selected ? (
              selected.runners.map((runner) => (
                <RunnerLine
                  key={`${selected.key}-${runner.trap}`}
                  runner={runner}
                  place={selected.result ? selected.result.indexOf(runner.trap) + 1 : undefined}
                />
              ))
            ) : (
              <p className="px-2 py-4 text-center text-[10px] text-brand-textMuted">
                {loading ? 'Duke lexuar feed-in…' : 'Nuk ka të dhëna ende'}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* ---- middle: prices board + combinations ---- */}
      <section className="min-w-0">
        <div className="rounded border border-brand-divider bg-brand-panel/60 p-1.5">
          <p className="mb-1 text-[9px] uppercase tracking-wide text-brand-textMuted">Fitues · kasetat</p>
          <div className="grid gap-1">
            {selected?.runners.map((runner) => (
              <div key={`odds-${selected.key}-${runner.trap}`} className="flex items-center gap-2 rounded border border-brand-divider bg-black/25 px-1.5 py-1">
                <TrapBadge trap={runner.trap} />
                <span className="min-w-0 flex-1 truncate text-[11px] text-brand-text">{runner.name}</span>
                <span className="rounded bg-orange-600 px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums text-white">
                  {runner.odds.toFixed(2)}
                </span>
              </div>
            ))}
            {!selected ? <p className="py-3 text-center text-[11px] text-brand-textMuted">—</p> : null}
          </div>
        </div>

        {selected?.forecast ? (
          <div className="mt-1.5 overflow-hidden rounded border border-brand-divider bg-brand-panel/60">
            <p className="bg-orange-600 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-white">Kombinime</p>
            <div className="overflow-x-auto p-1.5">
              <div className="grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${selected.runners.length + 1}, minmax(0, 1fr))` }}>
                <div className="flex items-end justify-center text-center text-[8px] font-bold leading-tight text-brand-textMuted">
                  1º ↓<br />2º →
                </div>
                {selected.runners.map((runner) => (
                  <span
                    key={`fh-${runner.trap}`}
                    className="flex h-5 items-center justify-center rounded text-[10px] font-black"
                    style={{ background: styleOf(runner.trap).bg, color: styleOf(runner.trap).text }}
                  >
                    {runner.trap}
                  </span>
                ))}
                {selected.runners.map((first, row) => (
                  <React.Fragment key={`fr-${first.trap}`}>
                    <span
                      className="flex h-7 items-center justify-center rounded text-[10px] font-black"
                      style={{ background: styleOf(first.trap).bg, color: styleOf(first.trap).text }}
                    >
                      {first.trap}
                    </span>
                    {selected.runners.map((second, column) => {
                      if (row === column) return <span key={`fc-${first.trap}-${second.trap}`} className="h-7 rounded bg-white/5" />;
                      const price = selected.forecast?.[row]?.[column] ?? null;
                      return (
                        <span
                          key={`fc-${first.trap}-${second.trap}`}
                          className="flex h-7 items-center justify-center rounded border border-brand-divider bg-white/90 font-mono text-[10px] font-bold tabular-nums text-black"
                        >
                          {price ? price.toFixed(2) : '—'}
                        </span>
                      );
                    })}
                  </React.Fragment>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </section>

      {/* ---- right: race list from the feed ---- */}
      <aside className="min-w-0 rounded border border-brand-divider bg-brand-panel/60">
        <div className="flex items-center bg-orange-600 px-2 py-1">
          <p className="text-[11px] font-bold text-white">Kartela ({races.length})</p>
          <button
            type="button"
            onClick={() => void pull()}
            className="ml-auto rounded border border-white/40 px-1.5 py-0.5 text-[9px] text-white/90 hover:bg-white/15"
          >
            {loading ? '…' : 'Rifresko'}
          </button>
        </div>
        <div className="max-h-[62vh] overflow-y-auto">
          {races.length === 0 ? (
            <p className="px-2 py-3 text-center text-[10px] text-brand-textMuted">
              {feedReady(config) ? (loading ? 'Duke lexuar…' : 'Nuk u gjet asnjë garë') : 'Pa feed'}
            </p>
          ) : (
            races.map((race) => {
              const active = race.key === selected?.key;
              const left = race.startsAt - now;
              return (
                <button
                  key={race.key}
                  type="button"
                  onClick={() => setSelectedKey(race.key)}
                  className={cn(
                    'flex w-full items-center gap-1.5 border-b border-brand-divider/50 px-1.5 py-1 text-left transition-colors last:border-b-0',
                    active ? 'bg-orange-600/25' : 'hover:bg-black/30',
                  )}
                >
                  <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', left <= 0 ? 'bg-red-500' : 'bg-emerald-400')} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[10px] text-brand-text">
                      #{race.label} {race.track}
                    </span>
                    <span className="block font-mono text-[9px] text-brand-textMuted">
                      {timeLabel(race.startsAt)} · {race.distance}m
                    </span>
                  </span>
                  <span className="font-mono text-[9px] tabular-nums text-brand-textMuted">
                    {left > 0 ? clockLabel(left) : 'live'}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
};

export default FeedRaceTerminal;
