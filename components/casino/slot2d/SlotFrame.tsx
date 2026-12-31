import React, { useEffect, useRef, useState } from 'react';
import CountUp from '../CountUp';
import StakeInput from '../StakeInput';
import { inSlot, soundOn, setSound, sfx } from '../slotSound';
import { startSlotMusic, stopSlotMusic } from '../slotMusic';
import { holdMusic } from '../casinoMusic';
import { closeSlotAudio, cue, openSlotAudio, playSlotAudio, slotMusic } from '../slotAudio';
import { useLiteMode } from '../../../utils/liteMode';
import Sparks from './Sparks';
import SlotBg from './SlotBg';
import { Pic } from './pictures';
import './slot2d.css';

// The page every slot shares: first page with a loading bar, title, the reels (children), spin / turbo / autoplay, balance, win and bet,
// paytable, big-win banner. It knows nothing about the game's rules: `spin` plays one round and says whether autoplay may go on.
export type Cur = 'ALL' | 'EUR';
const TWO = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); // made once: the counting win uses it on every frame
export const money = (n: number, cur: Cur) => `${TWO.format(Number(n))} ${cur === 'EUR' ? '€' : 'L'}`;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const AUTO = [10, 25, 50, 100];
const LOAD_MS = 1500; // the bar of the first page takes at least this long

const Icon: React.FC<{ d: string; fill?: boolean }> = ({ d, fill }) => <svg viewBox="0 0 24 24" aria-hidden fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
const I = {
  ring: 'M2.6 11.2A9.4 9.4 0 0 1 19 5.7M21.4 12.8A9.4 9.4 0 0 1 5 18.3M19.6 1.9v4.3h-4.3M4.4 22.1v-4.3h4.3',
  bolt: 'M13.5 2 5 13.5h5.5L9.5 22 19 9.5h-5.7z', auto: 'M8 5.5v13l11-6.5z', menu: 'M4 6.5h16M4 12h16M4 17.5h16', minus: 'M5 12h14', plus: 'M5 12h14M12 5v14',
  on: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4.5 4.5 0 0 1 0 6M18.5 6.5a8.5 8.5 0 0 1 0 11', off: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5',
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

export interface Banner { title: string; value: number; money: boolean; note?: string }
/** Shows a banner for `ms`; a tap closes it early. Used by the games through this hook. */
export function useBanner() {
  const [banner, setBanner] = useState<Banner | null>(null);
  const skip = useRef<(() => void) | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; skip.current?.(); }; }, []);
  const announce = async (b: Banner, ms: number) => {
    cue(b.money ? 'big' : 'bonus'); setBanner(b);
    await new Promise<void>((done) => { const t = window.setTimeout(done, ms); skip.current = () => { window.clearTimeout(t); done(); }; });
    skip.current = null; if (alive.current) setBanner(null);
  };
  return { banner, announce, skip };
}
export const BIG = ['', 'Big win', 'Mega win', 'Epic win'];

interface Props {
  name: string; logo?: string; bg: string; softBg?: boolean; /** landscape backdrop, shown sharp */ wideBg?: boolean; button: string; base: string;
  night?: boolean; counter?: string;
  /** pictures loaded, 0..1; the game can start at 1 */ loaded: number;
  icons: string[]; facts: string[];
  /** The game: its own music and effects. */ id: string;
  currency: Cur; onCurrency?: (c: Cur) => void;
  wallet: number; shown: number; stake: number; onStake: (n: number) => void; stakes: number[]; maxStake: number;
  win: number; msg: string; /** The pictures did not come: load them again. */ onRetry?: () => void; onMsg: (m: string) => void; busy: boolean;
  spin: (quick: boolean) => Promise<boolean>; hurry: () => void;
  banner: Banner | null; skipBanner: React.MutableRefObject<(() => void) | null>;
  burst: { id: number; power: number };
  paytable: React.ReactNode; children: React.ReactNode;
}

const SlotFrame: React.FC<Props> = (p) => {
  const { busy, stake, stakes, wallet, currency, win, msg, banner } = p;
  const [started, setStarted] = useState(false);
  const [bar, setBar] = useState(0);
  const [turbo, setTurbo] = useState(false);
  const [holding, setHolding] = useState(false);
  const [auto, setAuto] = useState(0);
  const [panel, setPanel] = useState<'' | 'pay' | 'bet' | 'auto'>('');
  const [snd, setSnd] = useState(() => { inSlot(true); return soundOn(); });
  // The recordings of the game come after its pictures; without them the small live music plays.
  const live = useRef(false); const heard = useRef({ started: false, snd: false }); const inside = p.loaded >= 1;
  useEffect(() => { inSlot(true); holdMusic(true); return () => { stopSlotMusic(); closeSlotAudio(); inSlot(false); holdMusic(false); }; }, []);
  useEffect(() => { if (inside) { live.current = false; openSlotAudio(p.id, () => { live.current = true; if (heard.current.started && heard.current.snd) startSlotMusic(p.name); }); } }, [inside, p.id, p.name]);
  useEffect(() => { heard.current = { started, snd }; if (started) playSlotAudio(snd); }, [started, snd]);
  useEffect(() => { if (started) slotMusic(p.night ? 'free' : 'base'); }, [started, p.night]);
  const lite = useLiteMode();
  const holdTimer = useRef(0);
  const heldSpin = useRef(false);
  const wentFull = useRef(false);
  const alive = useRef(true);
  const loaded = useRef(p.loaded); loaded.current = p.loaded;
  const ready = bar >= 100;

  // The bar follows the pictures that have really loaded, and never fills faster than LOAD_MS.
  useEffect(() => {
    alive.current = true; const t0 = Date.now();
    const t = window.setInterval(() => { const v = Math.min(100, Math.round(Math.min(loaded.current, (Date.now() - t0) / LOAD_MS) * 100)); setBar(v); if (v >= 100) window.clearInterval(t); }, 50);
    return () => { alive.current = false; window.clearInterval(t); if (wentFull.current && document.fullscreenElement) { try { window.screen.orientation.unlock(); } catch { /* ignore */ } void document.exitFullscreen().catch(() => {}); } };
  }, []);
  const begin = () => { if (!started && !ready && msg && p.onRetry) { p.onRetry(); return; } if (!ready || started) return; sfx.click(); setStarted(true); if (soundOn()) { playSlotAudio(true); cue('intro'); if (live.current) startSlotMusic(p.name); } void goLandscape().then((on) => { wentFull.current = on; if (on && !alive.current) void document.exitFullscreen().catch(() => {}); }); };

  const go = async (quick: boolean) => {
    if (busy || !started) return;
    if (wallet < stake) { p.onMsg('Insufficient balance'); setAuto(0); setHolding(false); return; }
    setPanel('');
    const goOn = await p.spin(quick || turbo);
    if (!goOn && alive.current) setAuto(0);
  };
  const goRef = useRef(go); goRef.current = go;

  // The next spin of autoplay, or of a spin button that is kept pressed.
  useEffect(() => {
    if (busy || (auto <= 0 && !holding)) return undefined;
    const t = window.setTimeout(() => { if (!holding) setAuto((a) => a - 1); void goRef.current(holding); }, win > 0 ? (turbo || holding ? 450 : 1200) : turbo || holding ? 80 : 350);
    return () => window.clearTimeout(t);
  }, [auto, holding, busy, wallet, stake, turbo, win]);

  const press = () => { if (p.skipBanner.current) p.skipBanner.current(); else if (busy) p.hurry(); else void go(false); };
  const keyRef = useRef<() => void>(() => {}); keyRef.current = () => { if (started) press(); else begin(); };
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (ev.code !== 'Space' || ev.repeat || (ev.target as HTMLElement)?.closest?.('input, button, textarea, select')) return;
      ev.preventDefault(); keyRef.current();
    };
    const release = () => { window.clearTimeout(holdTimer.current); setHolding(false); };
    const ends = ['pointerup', 'pointercancel', 'blur'];
    window.addEventListener('keydown', key); ends.forEach((e) => window.addEventListener(e, release));
    return () => { release(); window.removeEventListener('keydown', key); ends.forEach((e) => window.removeEventListener(e, release)); };
  }, []);

  const step = (dir: 1 | -1) => { sfx.click(); p.onStake(dir > 0 ? stakes.find((v) => v > stake) ?? stakes[stakes.length - 1] : [...stakes].reverse().find((v) => v < stake) ?? stakes[0]); };
  const locked = busy || auto > 0;
  const toggle = (x: typeof panel) => { sfx.click(); setPanel((o) => (o === x ? '' : x)); };
  const unit = currency === 'EUR' ? '€' : 'L';
  // five quick bets around the current one
  const near = Math.max(0, stakes.findIndex((v) => v >= stake)); const from = Math.max(0, Math.min(stakes.length - 5, near - 2));
  const quick = stakes.slice(from, from + 5);
  const logo = (cls: string) => (p.logo ? <Pic src={p.logo} alt={p.name} draggable={false} className={cls} /> : <span className={`${cls} s2-name`}>{p.name}</span>);

  return (
    <div className="s2-frame"><div style={{ ['--btn' as string]: p.button, background: p.base }} className={`s2${p.night ? ' s2-night' : ''}${lite ? ' s2-lite' : ''}${banner ? ' s2-celebrate' : ''}`}>
      <SlotBg src={p.bg} soft={p.softBg ? 22 : p.wideBg ? 0 : 44} night={p.night} />
      {logo('s2-logo')}
      <div className="s2-stage"><div className="s2-window" onClick={() => { if (busy) press(); }}>
        {p.children}
        {p.counter && !banner && <div className="s2-counter">{p.counter}</div>}
      </div></div>

      <div className="s2-bar">
        <div className="s2-tools">
          <button type="button" className="s2-sq" aria-label={snd ? 'Sound off' : 'Sound on'} onClick={() => { setSound(!snd); setSnd(!snd); if (snd) stopSlotMusic(); else if (live.current) startSlotMusic(p.name); }}><Icon d={snd ? I.on : I.off} /></button>
          <button type="button" className="s2-sq" aria-label="Paytable and rules" onClick={() => toggle('pay')}><Icon d={I.menu} /></button>
        </div>
        <div className="s2-left">
          {p.onCurrency && <button type="button" className="s2-sq s2-cur" aria-label="Change currency" disabled={locked} onClick={() => { sfx.click(); p.onCurrency!(currency === 'ALL' ? 'EUR' : 'ALL'); }}>{unit}</button>}
          <div className="s2-box s2-balance"><label>Balance</label><b>{money(p.shown, currency)}</b></div>
        </div>
        <div className="s2-mid">
          <div className={`s2-box s2-win${win > 0 && !msg ? ' on' : ''}`} aria-live="polite"><label>{msg ? 'Notice' : win > 0 ? 'Win' : ' '}</label><b>{msg ? <em>{msg}</em> : win > 0 ? <CountUp value={win} format={(n) => money(n, currency)} ms={700} /> : busy ? 'Good luck!' : <i>Hold SPIN for turbo</i>}</b></div>
          <div className="s2-chips" role="group" aria-label="Quick bets">{quick.map((v) => <button type="button" key={v} disabled={locked} aria-pressed={v === stake} onClick={() => { sfx.click(); p.onStake(v); }}>{v.toLocaleString()}</button>)}</div>
        </div>
        <div className="s2-bet">
          <button type="button" className="s2-sq" aria-label="Lower bet" disabled={locked || stake <= stakes[0]} onClick={() => step(-1)}><Icon d={I.minus} /></button>
          <button type="button" className="s2-box" aria-label="Choose bet" disabled={locked} onClick={() => toggle('bet')}><label>Bet</label><b>{money(stake, currency)}</b></button>
          <button type="button" className="s2-sq" aria-label="Raise bet" disabled={locked || stake >= stakes[stakes.length - 1]} onClick={() => step(1)}><Icon d={I.plus} /></button>
        </div>
      </div>

      <div className="s2-controls">
        <button type="button" className={`s2-round${turbo ? ' on' : ''}`} aria-pressed={turbo} aria-label="Turbo" onClick={() => { sfx.click(); setTurbo(!turbo); }}><Icon d={I.bolt} fill /></button>
        <button type="button" className={`s2-spin${busy ? ' busy' : ''}`} aria-label={busy ? 'Stop the reels' : 'Spin'} disabled={!busy && wallet < stake}
          onPointerDown={() => { heldSpin.current = false; holdTimer.current = window.setTimeout(() => { heldSpin.current = true; setAuto(0); setHolding(true); }, 480); }}
          onContextMenu={(e) => e.preventDefault()} onClick={() => { if (heldSpin.current) { heldSpin.current = false; return; } press(); }}>
          <Icon d={I.ring} /><small>{busy ? 'Stop' : 'Spin'}</small>
        </button>
        <button type="button" className={`s2-round${auto > 0 ? ' on' : ''}`} aria-label={auto > 0 ? 'Stop autoplay' : 'Autoplay'} disabled={busy && auto <= 0} onClick={() => { if (auto > 0) { sfx.click(); setAuto(0); } else toggle('auto'); }}>{auto > 0 ? <b>{auto}</b> : <Icon d={I.auto} fill />}</button>
      </div>

      <Sparks burst={p.burst} lite={lite} calm={busy} />

      {panel && (
        <div className="s2-pop" onClick={() => setPanel('')}><div className={`s2-card${panel === 'pay' ? ' s2-pay' : ''}`} role="dialog" aria-label={panel === 'pay' ? 'Paytable' : panel === 'bet' ? 'Bet' : 'Autoplay'} onClick={(e) => e.stopPropagation()}>
          <button type="button" className="s2-x" aria-label="Close" onClick={() => setPanel('')}>✕</button>
          {panel === 'pay' && p.paytable}
          {panel === 'bet' && <><h3>Your bet</h3><StakeInput value={stake} onChange={p.onStake} min={stakes[0]} max={p.maxStake} presets={stakes} unit={unit} balance={wallet} /><button type="button" className="s2-ok" onClick={() => setPanel('')}>Done</button></>}
          {panel === 'auto' && <><h3>Autoplay</h3><div className="s2-auto">{AUTO.map((n) => <button type="button" key={n} onClick={() => { setPanel(''); p.onMsg(''); setAuto(n); }}>{n}<small>spins</small></button>)}</div></>}
        </div></div>
      )}

      {banner && (
        <div className="s2-banner" role="status" onClick={() => p.skipBanner.current?.()}>
          <div className="s2-rays" aria-hidden /><h2>{banner.title}</h2>
          <strong>{banner.money ? <CountUp value={banner.value} format={(n) => money(n, currency)} ms={1700} /> : banner.value}</strong>
          <span>{banner.note}</span>
        </div>
      )}

      {!started && (
        <button type="button" className="s2-intro" aria-disabled={!ready && !msg} onClick={begin}>
          <SlotBg src={p.bg} soft={p.softBg ? 30 : 0} /><span className="s2-rays" aria-hidden />
          {logo('s2-intro-logo')}
          <span className="s2-intro-row" aria-hidden>{p.icons.map((s, i) => <Pic key={i} src={s} alt="" draggable={false} />)}</span>
          <span className="s2-intro-facts">{p.facts.map((f) => <i key={f}>{f}</i>)}</span>
          {msg ? <span className="s2-intro-err">{msg}</span> : ready ? <span className="s2-intro-go">Tap to start</span>
            : <span className="s2-intro-bar" role="progressbar" aria-valuenow={bar} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${bar}%` }} /><b>{bar}%</b></span>}
        </button>
      )}
    </div></div>
  );
};
export default SlotFrame;
