import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../../../services/api';
import { winTier } from '../BigWin';
import CountUp from '../CountUp';
import StakeInput from '../StakeInput';
import { soundOn, setSound, sfx, tone } from '../slotSound';
import { useLiteMode } from '../../../utils/liteMode';
import { slotArtInfo, type ArtInfo } from '../slotArt';
import { slotTheme, THEME_LOOK, captionsOf, zoomOf } from '../slotThemes';
import { SlotReels, viewWidth, VIEW_H } from './reelEngine';
import Sparks from './Sparks';
import './slot2d.css';

// The screen of every video slot (3 to 7 reels): its pictures come from public/slots/sym/<game id>, its colours from slotThemes.ts. The result,
// the stake and the prize are the server's (POST /casino/slot-games/<id>/spin); this screen only plays the round it gets back.
type Cur = 'ALL' | 'EUR';
const fmt = (n: number, cur: Cur) => `${Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur === 'EUR' ? '€' : 'L'}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const idleGrid = (game: api.VideoSlotInfo) => { const base = Object.keys(game.symbols).filter((k) => k !== 'WILD' && k !== 'SCATTER'); return Array.from({ length: game.reels ?? 5 }, (_, r) => [0, 1, 2].map((row) => base[(r * 3 + row * 2) % base.length])); };
// Lines of the classic 5 x 10 layout, for a game that does not send its own.
const PAYLINES = [[1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [2, 2, 2, 2, 2], [0, 1, 2, 1, 0], [2, 1, 0, 1, 2], [0, 0, 1, 2, 2], [2, 2, 1, 0, 0], [1, 0, 0, 0, 1], [1, 2, 2, 2, 1], [0, 1, 1, 1, 0]];
const AUTO = [10, 25, 50, 100];

const loadImages = (names: string[], url: (n: string) => string) => Promise.all(names.map((n) => new Promise<[string, HTMLImageElement]>((ok, bad) => { const i = new Image(); i.onload = () => ok([n, i]); i.onerror = () => bad(new Error('The pictures of the game did not load. Please open it again.')); i.src = url(n); }))).then((l) => Object.fromEntries(l));

const Icon: React.FC<{ d: string; fill?: boolean }> = ({ d, fill }) => <svg viewBox="0 0 24 24" aria-hidden fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
const I = {
  spin: 'M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3M18.5 2.5v4.6h-4.6M5.5 21.500v-4.6h4.6', stop: 'M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z',
  bolt: 'M13.500 2 5 13.500h5.500L9.500 22 19 9.500h-5.700z', auto: 'M8 5.500v13l11-6.500z', menu: 'M4 6.500h16M4 12h16M4 17.500h16', minus: 'M5 12h14', plus: 'M5 12h14M12 5v14', on: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4.500 4.500 0 0 1 0 6M18.500 6.500a8.500 8.500 0 0 1 0 11', off: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5',
};

/** A phone held upright: full screen + landscape where the browser can (Android). Elsewhere (iPhone) the page itself is drawn turned, see .gs-land. */
const goLandscape = async () => {
  try {
    if (!window.matchMedia('(orientation: portrait) and (pointer: coarse)').matches || document.fullscreenElement) return false;
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    await (window.screen.orientation as unknown as { lock: (o: string) => Promise<void> }).lock('landscape');
  } catch { /* not supported: the turned page stays */ }
  return !!document.fullscreenElement;
};

interface Props {
  game: api.VideoSlotInfo; stakes: { ALL: number[]; EUR: number[] }; balance: number; balanceEur: number;
  accountCurrency?: 'ALL' | 'EUR' | 'BOTH'; onBalances?: (lek: number, eur: number) => void;
}

const Slot2D: React.FC<Props> = ({ game, stakes, balance, balanceEur, accountCurrency = 'BOTH', onBalances }) => {
  const [currency, setCurrency] = useState<Cur>(accountCurrency === 'EUR' ? 'EUR' : 'ALL');
  const [stake, setStake] = useState(stakes[currency][3] ?? stakes[currency][0]);
  const [started, setStarted] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState<number | null>(null); // the balance on screen while a round plays (stake already off, prize not on yet)
  const [win, setWin] = useState(0);
  const [msg, setMsg] = useState('');
  const [free, setFree] = useState<{ n: number; of: number } | null>(null);
  const [banner, setBanner] = useState<{ kind: 'free' | 'total' | 'big'; tier?: number; value: number } | null>(null);
  const [turbo, setTurbo] = useState(false);
  const [holding, setHolding] = useState(false);
  const [auto, setAuto] = useState(0);
  const [panel, setPanel] = useState<'' | 'pay' | 'bet' | 'auto'>('');
  const [snd, setSnd] = useState(soundOn());
  const [burst, setBurst] = useState({ id: 0, power: 0 });
  const lite = useLiteMode();
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<SlotReels | null>(null);
  const shown = useRef<string[][]>(idleGrid(game));
  const alive = useRef(true);
  const running = useRef(false); // guards against two spins from two quick taps, before React has drawn `busy`
  const skipBanner = useRef<(() => void) | null>(null);
  const holdTimer = useRef(0);
  const heldSpin = useRef(false);

  const wentFull = useRef(false);
  const begin = () => { sfx.click(); setStarted(true); void goLandscape().then((on) => { wentFull.current = on; if (on && !alive.current) void document.exitFullscreen().catch(() => {}); }); };
  useEffect(() => () => { if (wentFull.current && document.fullscreenElement) { try { window.screen.orientation.unlock(); } catch { /* ignore */ } void document.exitFullscreen().catch(() => {}); } }, []);

  const lines = game.paylines ?? PAYLINES;
  const reels = game.reels ?? 5;
  const [art, setArt] = useState<ArtInfo | null>(null);
  const url = (name: string) => `/slots/sym/${game.id}/${name}.${art?.ext ?? 'webp'}`;
  const look = THEME_LOOK[slotTheme(game.id)];
  useEffect(() => {
    alive.current = true; let off = false; let ro: ResizeObserver | undefined;
    slotArtInfo(game.id).then((info) => {
      if (!off) setArt(info);
      return loadImages(Object.keys(game.symbols), (n) => `/slots/sym/${game.id}/${n}.${info?.ext ?? 'webp'}`);
    }).then((img) => {
      if (off || !canvas.current) return;
      const e = new SlotReels(canvas.current, img, shown.current, lines, lite, { body: look.body, zoom: zoomOf(game.id), captions: captionsOf(game.id) }, {
        onReelStop: (_, col) => { if (col.includes('SCATTER')) { tone(880, 0.25, 'triangle', 0.09); tone(1320, 0.3, 'triangle', 0.07, 0.08); } else sfx.stop(); },
        onTease: () => { for (let i = 0; i < 14; i += 1) tone(240 + i * 34, 0.1, 'sawtooth', 0.025, i * 0.12); },
      });
      engine.current = e; ro = new ResizeObserver(() => e.resize()); ro.observe(canvas.current); setReady(true);
    }).catch((e) => setMsg(e.message));
    return () => { off = true; alive.current = false; ro?.disconnect(); engine.current?.destroy(); engine.current = null; skipBanner.current?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, lite]);

  const wallet = currency === 'EUR' ? balanceEur : balance;
  const bal = held ?? wallet;

  // A message over the reels; a tap closes it early.
  const announce = useCallback(async (b: NonNullable<typeof banner>, ms: number) => {
    setBanner(b);
    await new Promise<void>((done) => { const t = window.setTimeout(done, ms); skipBanner.current = () => { window.clearTimeout(t); done(); }; });
    skipBanner.current = null; if (alive.current) setBanner(null);
  }, []);

  const spin = async (quick = false) => {
    const e = engine.current;
    if (running.current || !e || !started) return;
    if (wallet < stake) { setMsg('Insufficient balance'); setAuto(0); return; }
    running.current = true;
    const fast = quick || turbo;
    setBusy(true); setMsg(''); setWin(0); setPanel(''); setHeld(Math.round((wallet - stake) * 100) / 100);
    e.setFast(fast); e.start(); sfx.spin();
    const before = shown.current;
    let res: api.SlotRound;
    try {
      [res] = await Promise.all([api.casinoSlotSpin(game.id, stake, currency), sleep(fast ? 180 : 520)]);
    } catch (err: any) {
      if (alive.current) { e.reset(before); setMsg(err?.message || 'Connection problem. Please try again.'); setAuto(0); setHeld(null); setBusy(false); }
      running.current = false; return;
    }
    // The round is settled on the server whatever happens to this screen, so the wallet is always passed on.
    const settle = () => { if (res.balance !== undefined) onBalances?.(res.balance, res.balanceEur ?? balanceEur); };
    let sum = 0;
    for (let i = 0; i < res.spins.length; i += 1) {
      const sp = res.spins[i];
      if (i > 0) { setFree({ n: i, of: res.spins.length - 1 }); e.setFast(fast); e.start(); sfx.spin(); await sleep(fast ? 160 : 420); }
      await e.stop(sp.grid);
      if (!alive.current) { settle(); return; }
      shown.current = sp.grid;
      const trigger = !sp.free && sp.scatters >= 3;
      if (sp.wins.length || trigger) e.showWins(sp.wins, sp.grid, trigger);
      if (sp.win > 0) {
        sum += sp.win; setWin(Math.round(sum * 100) / 100); sfx.win(sp.win >= stake * 3);
        if (sp.win >= stake * 2) setBurst((b) => ({ id: b.id + 1, power: Math.min(3, sp.win / stake / 6 + 0.5) }));
      }
      if (trigger && res.freeSpins > 0) {
        await sleep(fast ? 500 : 1300); sfx.win(true);
        await announce({ kind: 'free', value: res.freeSpins }, 2600);
        if (!alive.current) { settle(); return; }
        e.setNight(true);
      } else if (res.spins.length > 1) await sleep(sp.win > 0 ? (fast ? 450 : 1100) : 250);
      if (!alive.current) { settle(); return; }
    }
    setWin(res.payout); settle(); setHeld(null);
    const tier = winTier(res.payout, stake);
    if (res.freeSpins > 0) { await sleep(400); setBurst((b) => ({ id: b.id + 1, power: 2 })); await announce({ kind: 'total', value: res.payout }, 3000); e.setNight(false); setFree(null); }
    else if (tier > 0) { await sleep(fast ? 300 : 700); setBurst((b) => ({ id: b.id + 1, power: 1 + tier })); await announce({ kind: 'big', tier, value: res.payout }, 3400); }
    running.current = false;
    if (!alive.current) return;
    setBusy(false);
    if (tier > 0 || res.freeSpins > 0) setAuto(0); // autoplay ends on a big moment, so the player sees it
  };
  const spinRef = useRef(spin); spinRef.current = spin;

  // The next spin of autoplay, or of a spin button that is kept pressed.
  useEffect(() => {
    if (busy || (auto <= 0 && !holding)) return undefined;
    if (wallet < stake) { setAuto(0); setHolding(false); setMsg('Insufficient balance'); return undefined; }
    const t = window.setTimeout(() => { if (!holding) setAuto((a) => a - 1); void spinRef.current(holding); }, win > 0 ? (turbo || holding ? 450 : 1200) : turbo || holding ? 80 : 350);
    return () => window.clearTimeout(t);
  }, [auto, holding, busy, wallet, stake, turbo, win]);

  const press = () => { if (skipBanner.current) skipBanner.current(); else if (busy) engine.current?.hurry(); else void spin(); };
  const pressRef = useRef(press); pressRef.current = press;
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (ev.code !== 'Space' || ev.repeat || (ev.target as HTMLElement)?.closest?.('input, button, textarea, select')) return;
      ev.preventDefault(); if (started) pressRef.current(); else setStarted(true);
    };
    const release = () => { window.clearTimeout(holdTimer.current); setHolding(false); };
    window.addEventListener('keydown', key); window.addEventListener('pointerup', release); window.addEventListener('pointercancel', release); window.addEventListener('blur', release);
    return () => { release(); window.removeEventListener('keydown', key); window.removeEventListener('pointerup', release); window.removeEventListener('pointercancel', release); window.removeEventListener('blur', release); };
  }, [started]);

  const list = stakes[currency];
  const step = (dir: 1 | -1) => { sfx.click(); setStake(dir > 0 ? list.find((v) => v > stake) ?? list[list.length - 1] : [...list].reverse().find((v) => v < stake) ?? list[0]); };
  const locked = busy || auto > 0;
  const toggle = (p: typeof panel) => { sfx.click(); setPanel((x) => (x === p ? '' : p)); };
  const lineBet = stake / game.lines;

  const logo = (cls: string) => (art?.logo ? <img src={url('logo')} alt={game.name} draggable={false} className={cls} /> : <span className={`${cls} s2-name`}>{game.name}</span>);
  const kinds = Object.keys(game.paytable).sort((a, b) => game.paytable[b][reels] - game.paytable[a][reels] || (a === 'WILD' ? -1 : 0));
  const counts = Array.from({ length: reels - 2 }, (_, i) => reels - i);
  const cash = (n: number) => fmt(Math.round(n * 100) / 100, currency);
  const stops = <Icon d={I.stop} fill />;
  return (
    <div className="s2-frame"><div style={{ ['--ar' as string]: (viewWidth(reels) / VIEW_H).toFixed(4), ['--btn' as string]: look.button, background: game.color[1] }} className={`s2${reels > 4 ? ' s2-wide' : ''}${free ? ' s2-night' : ''}${lite ? ' s2-lite' : ''}${banner ? ' s2-celebrate' : ''}`}>
      <div className={`s2-bg${art?.bg ? '' : ' s2-soft'}`} style={{ backgroundImage: `url(${art?.bg ? url('bg') : `/slots/${game.id}.jpg`})` }} /><div className="s2-shade" />

      {logo('s2-logo')}
      <div className="s2-stage"><div className="s2-window" onClick={() => { if (busy) press(); }}>
        <canvas ref={canvas} role="img" aria-label="Reels" />
        {free && !banner && <div className="s2-counter">Free spin {free.n} / {free.of} · ×{game.freeSpinMultiplier}</div>}
      </div></div>

      <div className="s2-controls">
        <button type="button" className={`s2-round${turbo ? ' on' : ''}`} aria-pressed={turbo} aria-label="Turbo" onClick={() => { sfx.click(); setTurbo(!turbo); }}><Icon d={I.bolt} fill /></button>
        <button type="button" className={`s2-spin${busy ? ' busy' : ''}`} aria-label={busy ? 'Stop the reels' : 'Spin'} title={busy ? 'Stop' : 'Spin (hold for turbo)'} disabled={!ready || (!busy && wallet < stake)}
          onPointerDown={() => { heldSpin.current = false; holdTimer.current = window.setTimeout(() => { heldSpin.current = true; setAuto(0); setHolding(true); }, 480); }}
          onContextMenu={(e) => e.preventDefault()} onClick={() => { if (heldSpin.current) { heldSpin.current = false; return; } press(); }}>
          {busy ? stops : <Icon d={I.spin} />}<small>{busy ? 'Stop' : 'Hold for turbo'}</small>
        </button>
        <button type="button" className={`s2-round${auto > 0 ? ' on' : ''}`} aria-label={auto > 0 ? 'Stop autoplay' : 'Autoplay'} disabled={busy && auto <= 0} onClick={() => { if (auto > 0) { sfx.click(); setAuto(0); } else toggle('auto'); }}>{auto > 0 ? <b>{auto}</b> : <Icon d={I.auto} fill />}</button>
      </div>

      <div className="s2-bar">
        <div className="s2-left">
          {accountCurrency === 'BOTH' && <button type="button" className="s2-sq s2-cur" aria-label="Change currency" disabled={locked} onClick={() => { const c: Cur = currency === 'ALL' ? 'EUR' : 'ALL'; sfx.click(); setCurrency(c); setStake(stakes[c][3] ?? stakes[c][0]); setWin(0); setMsg(''); }}>{currency === 'ALL' ? 'L' : '€'}</button>}
          <div className="s2-box s2-balance"><label>Balance</label><b>{fmt(bal, currency)}</b></div>
        </div>
        <div className={`s2-box s2-win${win > 0 ? ' on' : ''}`} aria-live="polite"><label>{msg ? 'Notice' : 'Win'}</label><b>{msg ? <em>{msg}</em> : win > 0 ? <CountUp value={win} format={(n) => fmt(n, currency)} ms={700} /> : busy ? 'Good luck!' : fmt(0, currency)}</b></div>
        <div className="s2-bet">
          <button type="button" className="s2-sq" aria-label="Lower bet" disabled={locked || stake <= list[0]} onClick={() => step(-1)}><Icon d={I.minus} /></button>
          <button type="button" className="s2-box" aria-label="Choose bet" disabled={locked} onClick={() => toggle('bet')}><label>Bet</label><b>{fmt(stake, currency)}</b></button>
          <button type="button" className="s2-sq" aria-label="Raise bet" disabled={locked || stake >= list[list.length - 1]} onClick={() => step(1)}><Icon d={I.plus} /></button>
        </div>
        <div className="s2-tools">
          <button type="button" className="s2-sq" aria-label={snd ? 'Sound off' : 'Sound on'} onClick={() => { setSound(!snd); setSnd(!snd); }}><Icon d={snd ? I.on : I.off} /></button>
          <button type="button" className="s2-sq" aria-label="Paytable and rules" onClick={() => toggle('pay')}><Icon d={I.menu} /></button>
        </div>
      </div>

      <Sparks burst={burst} lite={lite} />

      {(panel === 'bet' || panel === 'auto') && (
        <div className="s2-pop" onClick={() => setPanel('')}><div className="s2-card" role="dialog" aria-label={panel === 'bet' ? 'Bet' : 'Autoplay'} onClick={(e) => e.stopPropagation()}>
          <h3>{panel === 'bet' ? 'Your bet' : 'Autoplay'}</h3>
          {panel === 'bet'
            ? <><StakeInput value={stake} onChange={setStake} min={list[0]} max={currency === 'EUR' ? 10000000 : 100000000} presets={list} unit={currency === 'EUR' ? '€' : 'L'} balance={wallet} /><button type="button" className="s2-ok" onClick={() => setPanel('')}>Done</button></>
            : <div className="s2-auto">{AUTO.map((n) => <button type="button" key={n} onClick={() => { setPanel(''); setMsg(''); setAuto(n); }}>{n}<small>spins</small></button>)}</div>}
        </div></div>
      )}

      {panel === 'pay' && (
        <div className="s2-pop" onClick={() => setPanel('')}><div className="s2-card s2-pay" role="dialog" aria-label="Paytable" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="s2-x" aria-label="Close" onClick={() => setPanel('')}>✕</button>
          <h3>Paytable</h3><p>Prizes for equal symbols on a line, from the left, at a bet of {fmt(stake, currency)}</p>
          <div className="s2-grid">
            {kinds.map((k) => <div key={k}><img src={url(k)} alt="" /><dl>{counts.map((n) => <React.Fragment key={n}><dt>{n}×</dt><dd>{cash(game.paytable[k][n] * lineBet)}</dd></React.Fragment>)}</dl></div>)}
          </div>
          <div className="s2-rule"><img src={url('WILD')} alt="Wild" /><p>The wild stands in for every symbol except the scatter.{game.wildExpand ? ' It spreads over its whole reel.' : ''}</p></div>
          <div className="s2-rule"><img src={url('SCATTER')} alt="Scatter" /><p>Three or more scatters anywhere start the free spins, where line prizes are ×{game.freeSpinMultiplier}: {[...counts].reverse().map((n) => `${n} pay ${cash(game.scatterPay[n] * stake)} + ${game.freeSpins[n]} spins`).join(' · ')}.</p></div>
          <h3>{game.lines} pay lines</h3>
          <div className="s2-lines">{lines.map((l, i) => <svg key={i} viewBox={`0 0 ${reels * 22} 66`} role="img" aria-label={`Line ${i + 1}`}>{l.flatMap((_, r) => [0, 1, 2].map((row) => <rect key={`${r}${row}`} x={r * 22 + 2} y={row * 22 + 2} width="18" height="18" rx="5" fill={l[r] === row ? '#ffc928' : 'rgba(255,255,255,.16)'} />))}</svg>)}</div>
        </div></div>
      )}

      {banner && (
        <div className={`s2-banner s2-${banner.kind}`} role="status" onClick={() => skipBanner.current?.()}>
          <div className="s2-rays" aria-hidden />
          <h2>{banner.kind === 'big' ? ['', 'Big win', 'Mega win', 'Epic win'][banner.tier!] : 'Free spins'}</h2>
          <strong>{banner.kind === 'free' ? banner.value : <CountUp value={banner.value} format={(n) => fmt(n, currency)} ms={1700} />}</strong>
          <span>{banner.kind === 'free' ? `Line prizes ×${game.freeSpinMultiplier}` : banner.kind === 'total' ? 'Total win' : ''}</span>
        </div>
      )}

      {!started && (
        <button type="button" className="s2-intro" disabled={!ready} onClick={begin}>
          {logo('s2-intro-logo')}
          <span className="s2-intro-row" aria-hidden>{[kinds[2], 'WILD', kinds.find((k) => k !== 'WILD')!, 'SCATTER', kinds[3]].map((s) => <img key={s} src={url(s)} alt="" draggable={false} />)}</span>
          <span className="s2-intro-go">{msg || (ready ? 'Tap to start' : 'Loading…')}</span>
        </button>
      )}
    </div></div>
  );
};

export default Slot2D;
