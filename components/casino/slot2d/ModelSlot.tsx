import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as api from '../../../services/api';
import { winTier } from '../BigWin';
import { sfx, tone as beep } from '../slotSound';
import { cue } from '../slotAudio';
import { useLiteMode } from '../../../utils/liteMode';
import { slotArtInfo, type ArtInfo } from '../slotArt';
import { artUrl } from '../artUrl';
import { Board, mix, type BoardStyle, type Coin } from './boardEngine';
import { Rings } from './ringEngine';
import { freeNoteOf, howItPlays, modelFacts } from './modelText';
import { loadPicture } from './pictures';
import { LOOKS } from './slotLooks';
import { captionsOf, hasWideBg } from '../slotThemes';
import SlotFrame, { BIG, money, sleep, useBanner, type Cur } from './SlotFrame';

// The slots with another way to play (server/slots/models.js): falling groups, ways, coins, wheel, walking wilds, hidden prizes...
// The server draws the whole round as a list of frames; this screen plays them one after the other and adds nothing of its own.
const STYLE: Record<api.SlotModel, BoardStyle> = { cluster: 'cells', ways: 'pillars', diamond: 'steps', coins: 'vault', shifting: 'tall', wheel: 'windows', walking: 'frames', both: 'glass', collect: 'gauge', pick: 'stone', blast: 'candy',
  heads: 'cells', flight: 'frames', bubbles: 'glass', castle: 'stone', hole: 'pillars', forge: 'vault', ages: 'gauge', glass: 'glass', twin: 'glass', monster: 'frames', map: 'pillars', magnet: 'cells', sky: 'tall', storm: 'candy', empire: 'cells', giant: 'drum', rings: 'glass', mega: 'candy', tower: 'vault',
  book: 'pillars', lock: 'cells', shots: 'frames', linked: 'pillars', split: 'frames', swap: 'glass', sticky: 'pillars', purge: 'pillars', nudge: 'glass', wheels: 'glass', cash: 'vault', mystery: 'stone', spots: 'cells', multiwild: 'glass', anywhere: 'glass', shuffle: 'candy', stampede: 'frames', kicks: 'glass', combo: 'pillars', heroes: 'gauge' };
const KEYS = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'];
const shapeOf = (g: api.VideoSlotInfo) => g.shape ?? (g.model === 'sky' ? [3, 3, 3, 3, 3] : null) ?? [3, 5, 6, 4, 6, 2];
/** The sound of whatever is special in this game. Quick ticks (the wheel, the steps of the ship) stay small tones of their own. */
const tone: typeof beep = (freq, dur, ...rest) => { if (dur < 0.15 || !cue('feature')) beep(freq, dur, ...rest); };
const idle = (g: api.VideoSlotInfo) => shapeOf(g).map((h, c) => Array.from({ length: h }, (_, r) => KEYS[(c * 3 + r * 2) % 7]));

const GROUPS = new Set<api.SlotModel>(['cluster', 'blast', 'heads', 'forge', 'magnet', 'storm', 'empire']);
const AGE = ['The present', 'Ancient Egypt', 'The middle ages', 'The future'];
const towersOf = (id: string) => { try { return Number(localStorage.getItem(`castle:${id}`)) || 0; } catch { return 0; } };

/** Until a game has its pictures, its symbols are drawn as characters. */
const drawn = (text: string) => {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256; const k = c.getContext('2d')!; k.font = '190px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'; k.textAlign = 'center'; k.textBaseline = 'middle';
  k.shadowColor = 'rgba(0,0,0,.55)'; k.shadowBlur = 14; k.shadowOffsetY = 6; k.fillStyle = '#fff'; k.fillText(text, 128, 140); return c;
};

// The wheel: the server has already said where it stops.
const Wheel: React.FC<{ segments: number[]; turn: { index: number; id: number } | null; color: string; label: (n: number) => string }> = ({ segments, turn, color, label }) => {
  const [deg, setDeg] = useState(0); const n = segments.length; const step = 360 / n; const top = Math.max(...segments);
  useEffect(() => { if (turn) setDeg((d) => Math.ceil(d / 360) * 360 + 360 * 4 - turn.index * step); }, [turn, step]);
  return (
    <div className={`s2-wheel${turn ? ' on' : ''}`} aria-hidden><svg viewBox="-104 -104 208 208" style={{ transform: `rotate(${deg}deg)` }}>
      <circle r="102" fill="#ffd978" /><circle r="98" fill="#3a1405" />
      {segments.map((v, i) => { const a = ((i - 0.5) * step - 90) * Math.PI / 180; const b = ((i + 0.5) * step - 90) * Math.PI / 180; return (
        <g key={i}><path d={`M0 0L${95 * Math.cos(a)} ${95 * Math.sin(a)}A95 95 0 0 1 ${95 * Math.cos(b)} ${95 * Math.sin(b)}Z`} fill={v === top ? '#ffcf4a' : i % 2 ? color : mix(color, '#000000', 0.45)} stroke="#ffe9a8" strokeWidth="1" />
          <text transform={`rotate(${i * step}) translate(0 -66)`} textAnchor="middle" dominantBaseline="middle" fontSize="14" fontWeight="900" fill={v === top ? '#3a1405' : '#fff'}>{label(v)}</text></g>); })}
      <circle r="20" fill="#ffd978" /><circle r="14" fill={mix(color, '#000000', 0.3)} />
    </svg><i /></div>
  );
};

interface Props { game: api.VideoSlotInfo; stakes: { ALL: number[]; EUR: number[] }; balance: number; balanceEur: number; accountCurrency?: 'ALL' | 'EUR' | 'BOTH'; onBalances?: (lek: number, eur: number) => void }

const ModelSlot: React.FC<Props> = ({ game, stakes, balance, balanceEur, accountCurrency = 'BOTH', onBalances }) => {
  const [currency, setCurrency] = useState<Cur>(accountCurrency === 'EUR' ? 'EUR' : 'ALL');
  const [stake, setStake] = useState(stakes[currency][3] ?? stakes[currency][0]);
  const [loaded, setLoaded] = useState(0); const [tries, setTries] = useState(0);
  const [icons, setIcons] = useState<Record<string, string>>({});
  const [art, setArt] = useState<ArtInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState<number | null>(null);
  const [win, setWin] = useState(0);
  const [msg, setMsg] = useState('');
  const [free, setFree] = useState<{ n: number; of: number } | null>(null);
  const [mult, setMult] = useState(1);
  const [lives, setLives] = useState<number | null>(null);
  const [meter, setMeter] = useState<{ got: number; need: number; level: number } | null>(null);
  const [turn, setTurn] = useState<{ index: number; id: number } | null>(null);
  const [picks, setPicks] = useState<{ prizes: number[]; picks: number; open: number[]; done: boolean } | null>(null);
  const [scene, setScene] = useState(0); // the age, or the level of the climb: another backdrop
  const [foe, setFoe] = useState<api.SlotFrameData['monster'] | null>(null); const [hit, setHit] = useState(0);
  const [sail, setSail] = useState<{ path: number[]; at: number; roll: number; left: number; seen: number[] } | null>(null);
  const [lift, setLift] = useState<number | null>(null); // the floor of the golden lift
  const [chosen, setChosen] = useState<string | null>(null); const [out, setOut] = useState<number | null>(null); const [help, setHelp] = useState<{ hero: number; mult: number } | null>(null); const [kicks, setKicks] = useState<{ goals: boolean[]; prizes: number[]; shown: number } | null>(null);
  const [fairy, setFairy] = useState(false); const [towers, setTowers] = useState(() => towersOf(game.id));
  const [burst, setBurst] = useState({ id: 0, power: 0 });
  const { banner, announce, skip } = useBanner();
  const lite = useLiteMode();
  const canvas = useRef<HTMLCanvasElement>(null);
  const board = useRef<Board | null>(null);
  const last = useRef(idle(game));
  const alive = useRef(true); const running = useRef(false); const speed = useRef(1);
  const pickAt = useRef<((i: number) => void) | null>(null);
  const look = LOOKS[game.id]; const rules = game.rules!; const model = game.model!; const [a, b] = game.color;
  const short = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: n < 10 ? 2 : n < 100 ? 1 : 0 });

  useEffect(() => {
    alive.current = true; let off = false; let ro: ResizeObserver | undefined; let n = 0; const names = Object.keys(game.symbols);
    slotArtInfo(game.id).then(async (info) => {
      const extra = (info?.keys ?? []).filter((k) => /^A\d/.test(k)); const pics = Object.fromEntries(await Promise.all([...names, ...extra].map(async (k): Promise<[string, HTMLImageElement | HTMLCanvasElement]> => { const p = info?.keys.includes(k) ? await loadPicture(artUrl(`/slots/sym/${game.id}/${k}.${info.ext}`), () => !off) : drawn(game.symbols[k]); n += 1; if (!off) setLoaded(n / (names.length + 1)); return [k, p]; })));
      if (model === 'mystery') pics.Q = drawn('❓');
      if (off || !canvas.current) return;
      setArt(info); setIcons(Object.fromEntries(Object.entries(pics).map(([k, p]) => [k, p instanceof HTMLCanvasElement ? p.toDataURL() : p.src])));
      const make = (o: ConstructorParameters<typeof Board>[3]) => (model === 'rings' ? new Rings(canvas.current!, pics, last.current, o) as unknown as Board : new Board(canvas.current!, pics, last.current, o));
      const e = make({
        look, style: game.drum || look?.drum ? 'drum' : STYLE[model], color: game.color, lite, split: model === 'twin', coinText: (c: Coin) => c.jackpot ?? short(c.value), captions: game.refit ? (({ WILD: w, SCATTER: x }) => ({ ...(w ? { WILD: w } : {}), ...(x && ['book', 'lock', 'shots', 'linked', 'split', 'swap', 'sticky', 'purge', 'nudge', 'mystery', 'spots', 'multiwild', 'anywhere', 'shuffle', 'stampede', 'heroes', 'glass'].includes(model) ? { SCATTER: 'BONUS' } : {}) }))(captionsOf(game.id)) : ['blast', 'storm', 'giant', 'rings'].includes(model) ? {} : model === 'tower' ? { WILD: 'WILD' } : model === 'empire' ? { WILD: 'WILD' } : { WILD: 'WILD', ...(model === 'coins' ? {} : { ...(['hole', 'forge', 'magnet', 'heads'].includes(model) ? {} : { SCATTER: model === 'wheel' ? 'WHEEL' : model === 'map' ? 'MAP' : 'BONUS' }) }) },
        onStop: (c, col) => { sfx.stop(c); if (col.includes('SCATTER')) { if (!cue('scatter')) beep(880, 0.22, 'triangle', 0.08); } else if (col.includes('WILD')) cue('wild'); },
      });
      board.current = e; ro = new ResizeObserver(() => e.resize()); ro.observe(canvas.current); void e.warm().then(() => { if (!off) setLoaded(1); });
    }).catch((e) => { if (!off) setMsg(e.message); });
    return () => { off = true; alive.current = false; ro?.disconnect(); board.current?.destroy(); board.current = null; pickAt.current?.(-1); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, lite, tries]);

  const wallet = currency === 'EUR' ? balanceEur : balance;
  const wait = (ms: number) => sleep(ms / speed.current);

  /** The player opens `f.picks` of the 12 places; the next prize of the shuffled list lies behind each. Nobody touches: one opens by itself. */
  const pick = async (f: api.SlotFrameData, add: (n: number) => void) => {
    const open: number[] = []; const all = f.prizes!; setPicks({ prizes: all, picks: f.picks!, open: [], done: false });
    while (open.length < f.picks! && alive.current) {
      const at = await new Promise<number>((ok) => { const t = window.setTimeout(() => ok(-1), speed.current > 1.5 ? 500 : open.length ? 3500 : 7000); pickAt.current = (i) => { if (i >= 0 && open.includes(i)) return; window.clearTimeout(t); ok(i); }; });
      const free_ = Array.from({ length: all.length }, (_, i) => i).filter((i) => !open.includes(i));
      open.push(at >= 0 ? at : free_[Math.floor(Math.random() * free_.length)]); sfx.win(open.length === f.picks); add(all[open.length - 1]);
      setPicks({ prizes: all, picks: f.picks!, open: [...open], done: false });
    }
    pickAt.current = null; await wait(700); setPicks((p) => p && { ...p, done: true }); await wait(2200); setPicks(null);
  };

  /** The ship sails over the map: one throw per frame. */
  const sailTo = async (f: api.SlotFrameData, from: number) => {
    setSail((x) => ({ path: f.path!, at: from, roll: f.roll!, left: f.left!, seen: x?.seen ?? [] })); tone(520, 0.12, 'square', 0.05); await wait(from < 0 ? 1100 : 650);
    for (let k = from + 1; k <= f.at! && alive.current; k += 1) { setSail((x) => x && { ...x, at: k }); tone(380 + k * 22, 0.14, 'triangle', 0.08); await wait(330); }
    setSail((x) => x && { ...x, seen: [...x.seen, f.at!] }); sfx.win(f.at === f.path!.length - 1); await wait(750);
  };

  const spin = async (quick: boolean): Promise<boolean> => {
    const e = board.current; if (running.current || !e) return false;
    running.current = true; speed.current = quick ? 2.6 : 1; e.setSpeed(speed.current);
    setBusy(true); setMsg(''); setWin(0); setMult(1); setTurn(null); setScene(0); setFoe(null); setLift(null); setChosen(null); setOut(null); setHelp(null); setKicks(null); e.setStuck?.([]); e.setSwap({}); if (model === 'heads' || model === 'empire') setMeter({ got: 0, need: rules.need || 4, level: 0 }); setHeld(Math.round((wallet - stake) * 100) / 100); e.start(); sfx.spin();
    let res: api.SlotModelRound;
    try { [res] = await Promise.all([api.casinoSlotModelSpin(game.id, stake, currency), sleep(quick ? 200 : 520)]); } catch (err: any) {
      if (alive.current) { e.set(last.current); setMsg(err?.message || 'Connection problem. Please try again.'); setHeld(null); setBusy(false); }
      running.current = false; return false;
    }
    // The round is settled on the server whatever happens to this screen, so the wallet is always passed on.
    const settle = () => { if (res.balance !== undefined) onBalances?.(res.balance, res.balanceEur ?? balanceEur); running.current = false; };
    let sum = 0; const add = (v: number) => { if (v > 0) { sum += v; setWin(Math.round(sum * 100) / 100); } };
    const pays = (f: api.SlotFrameData) => { add(f.win); if (f.win > 0) { sfx.win(f.win >= stake * 3); if (f.win >= stake * 2) setBurst((x) => ({ id: x.id + 1, power: Math.min(3, f.win / stake / 6 + 0.5) })); } };
    const cellsOf = (g: string[][], s: string) => g.flatMap((col, c) => col.map((x, r): [string, number, number] => [x, c, r]).filter(([x]) => x === s).map(([, c1, r1]): [number, number] => [c1, r1]));
    let prev: api.SlotFrameData | null = null; let inFree = false; let at = -1; let built = towersOf(game.id); let floors = 0;
    for (let i = 0; i < res.frames.length; i += 1) {
      const f = res.frames[i]; const next = res.frames[i + 1];
      if (!alive.current) { settle(); return false; }
      if (f.free && !inFree) {
        if (f.chosen) setChosen(f.chosen); inFree = true; const g = prev!.grid!; if (model !== 'empire') e.show([], cellsOf(g, 'SCATTER')); sfx.win(true); await wait(1100);
        await announce({ title: model === 'giant' ? 'The stage is lit' : model === 'heads' ? 'Seven heads down' : model === 'empire' ? 'The throne' : model === 'monster' ? 'The hunt begins' : 'Free spins', value: f.free.of, money: false, note: freeNote }, 2600); if (model === 'collect' || model === 'castle') setMeter({ got: 0, need: rules.need, level: 0 }); if (model === 'heads') setMeter(null); if (model === 'monster') setScene(1); if (model === 'monster') setFoe({ hp: rules.need, max: rules.need, level: 0, hit: 0 });
      }
      if (f.free) setFree(f.free);
      if (f.age !== undefined && f.age !== prev?.age) { setScene(f.age); e.setSwap(f.age && art?.keys.includes(`A${f.age}S7`) ? { S5: `A${f.age}S5`, S6: `A${f.age}S6`, S7: `A${f.age}S7` } : {}); if (f.age) { sfx.win(true); await announce({ title: AGE[f.age], value: f.mult ?? 1, money: false, note: `All prizes ×${f.mult}` }, 1700); } }
      if (f.level !== undefined && f.kind !== 'prize' && f.level > (prev?.level ?? 0) && !f.free) { setScene(f.level); tone(200, 0.6, 'sawtooth', 0.06, 0, 700); }
      setMult(f.bubbles ? 1 : f.mult ?? 1); if (f.chosen) setChosen(f.chosen); if (f.out !== undefined) { if (f.out > (prev?.out ?? 0)) tone(500, 0.3, 'sawtooth', 0.06, 0, 120); setOut(f.out); } if (f.hero === undefined) setHelp(null);
      if (f.flag) { sfx.win(true); await announce({ title: 'The race is on', value: f.mult ?? 1, money: false, note: `Prizes start at ×${f.mult}` }, 1900); }
      if (f.kind === 'spin') { if (i > 0) { const held = f.keep as number[] | undefined; if (held) { e.show([], held.map((c): [number, number] => [c, 0])); tone(300, 0.5, 'sawtooth', 0.06, 0, 900); await wait(750); } e.start(held); sfx.spin(); if (f.stuck) e.setStuck(f.stuck); if (f.still) e.badges(f.bubbles ?? []); await wait(held ? 700 : 380); } if (f.linked) { e.link(f.linked); tone(300, 0.4, 'triangle', 0.08, 0, 520); await wait(250); } const own = f.giant?.name ? f.grid!.map((l, c) => (c >= f.giant!.c && c < f.giant!.c + f.giant!.size ? l.map((_, r) => KEYS[(c * 2 + r * 3 + i) % 7]) : l)) : f.grid!; await e.stop(own, f.coins); if (f.giant) { tone(70, 0.4, 'sawtooth', 0.14, 0.1, 40); await e.dropGiant(f.giant); if (f.giant.name) e.put(f.grid!); } if (f.bubbles && f.still) setMult(1); else if (f.bubbles) { tone(600, 0.5, 'sine', 0.07, 0, 1200); if (model === 'empire') { tone(60, 0.5, 'sawtooth', 0.12, 0, 30); } await e.bubble(f.bubbles, ['empire', 'split', 'multiwild'].includes(model)); setMult(f.mult ?? 1); await wait(250); } }
      else if (f.kind === 'lock') { tone(700, 0.3, 'triangle', 0.08, 0, 980); await e.respin(f.grid!, f.keep as [number, number][]); sfx.stop(i); }
      else if (f.kind === 'swap') { tone(260, 0.5, 'sine', 0.09, 0, 900); await e.trade(f.grid!, f.reels![0], f.reels![1]); sfx.stop(f.reels![0]); }
      else if (f.kind === 'cash') { e.show([], [...f.cells!, f.to!]); cue('wild'); await wait(800); await e.suck(f.cells!, f.to!, false); }
      else if (f.kind === 'kicks') {
        e.show([], cellsOf(prev!.grid!, 'SCATTER')); sfx.win(true); await wait(1000); await announce({ title: 'Penalty kicks', value: f.kicks!.length, money: false, note: 'Every goal in a row pays more' }, 2100); setKicks({ goals: f.kicks!, prizes: f.prizes!, shown: 0 });
        for (let k = 0; k < f.kicks!.length && alive.current; k += 1) { beep(180, 0.12, 'square', 0.08, 0, 90); await wait(620); setKicks({ goals: f.kicks!, prizes: f.prizes!, shown: k + 1 }); if (f.kicks![k]) { sfx.win(false); add(f.prizes![k]); } else beep(140, 0.3, 'sawtooth', 0.06, 0, 70); await wait(420); }
        await wait(1500); setKicks(null);
      }
      else if (f.kind === 'turn') { tone(420, 0.4, 'triangle', 0.08, 0, 760); await (e as unknown as Rings).turn(f.grid!, f.ring!); sfx.stop(2); }
      else if (f.kind === 'lift') {
        e.show([], cellsOf(prev!.grid!, 'SCATTER')); sfx.win(true); await wait(900);
        for (let k = f.from!; k <= f.at! && alive.current; k += 1) { setLift(k); beep(330 * 1.12 ** k, 0.14, 'triangle', 0.09); await wait(420 + k * 45); }
        setBurst((x) => ({ id: x.id + 1, power: f.at! > 5 ? 3 : 1.5 })); await announce({ title: f.at === rules.prizes!.length - 1 ? 'Jackpot' : `Floor ${f.at! + 1}`, value: f.win, money: true, note: 'The lift stops here' }, 2400);
      } else if (f.kind === 'fall') {
        const gone = prev!.gone ?? prev!.wins!.flatMap((w) => w.cells);
        if (prev!.hole) { tone(120, 0.7, 'sawtooth', 0.1, 0, 40); await e.suck(gone, prev!.hole); }
        if (prev!.blasts) { tone(90, 0.35, 'sawtooth', 0.12, 0, 40); await e.blast(prev!.blasts); }
        if (prev!.rowsGone) { tone(900, 0.3, 'triangle', 0.1, 0, 300); await e.sweep(prev!.rowsGone); }
        if (prev!.bomb) { tone(90, 0.35, 'sawtooth', 0.12, 0, 40); await e.blast(cellsOf(prev!.grid!, prev!.bomb).slice(0, 12)); }
        if (f.shatter) tone(2400, 0.18, 'square', 0.05, 0, 900);
        await e.fall(f.grid!, f.drop!, gone, f.shatter); sfx.stop();
      } else if (f.kind === 'morph') {
        if (f.magnet) { tone(160, 0.6, 'square', 0.06, 0, 420); const top = f.grid![f.magnet[0]][f.magnet[1]]; await e.suck(cellsOf(prev!.grid!, top).filter(([c, r1]) => f.grid![c][r1] !== top), f.magnet, false); await e.morph(f.grid!, f.cells!, 45, () => tone(700, 0.05, 'triangle', 0.05)); }
        else if (model !== 'flight') { if (f.hero !== undefined) { setHelp({ hero: f.hero, mult: f.mult ?? 1 }); cue('wild'); await wait(700); } else tone(420, 0.5, 'triangle', 0.08, 0, 880); await e.morph(f.grid!, f.cells!, Math.max(35, Math.min(150, 900 / Math.max(1, f.cells!.length))), () => beep(900, 0.04, 'triangle', 0.03)); }
        else { setFairy(true); await wait(450); await e.morph(f.grid!, f.cells!, 240, () => tone(1200, 0.2, 'triangle', 0.08)); setFairy(false); }
      } else if (f.kind === 'step') { if (at < 0) { e.show([], cellsOf(prev!.grid!, 'SCATTER')); sfx.win(true); await wait(1000); } await sailTo(f, at); at = f.at!; }
      else if (f.kind === 'prize') { tone(80, 0.6, 'sawtooth', 0.14, 0, 30); setBurst((x) => ({ id: x.id + 1, power: 3 })); await announce({ title: 'Monster beaten', value: f.win, money: true, note: f.level! < 3 ? 'Three more spins, and a stronger one comes' : 'That was the last one' }, 2400); if (f.level! < 3) setFoe({ hp: rules.need + (f.level! + 1) * 2, max: rules.need + (f.level! + 1) * 2, level: f.level! + 1, hit: 0 }); else setFoe(null); }
      else if (f.kind === 'walk') { tone(420, 0.3, 'triangle', 0.06, 0, 640); await e.walk(f.grid!, f.moved!); }
      else if (f.kind === 'hold') {
        if (prev!.kind !== 'hold') { sfx.win(true); e.show([], prev!.coins!.map((c): [number, number] => [c.c, c.r])); await wait(900); await announce({ title: 'Hold the coins', value: 3, money: false, note: 'Respins. Every new coin gives the three back' }, 2300); e.startHold(); }
        setLives(f.lives!); await e.land(f.coins!); if (f.coins!.length) tone(990, 0.2, 'triangle', 0.09); await wait(260);
        if (f.end) { if (f.grand) await announce({ title: 'Grand jackpot', value: f.grand, money: true, note: 'The whole board is full' }, 3200); await wait(500); setLives(null); }
      } else if (f.kind === 'wheel') { e.show([], cellsOf(prev!.grid!, 'SCATTER')); await wait(500); setTurn({ index: f.index!, id: i }); for (let k = 0; k < 16; k += 1) tone(700, 0.03, 'square', 0.03, (k * k * 0.014)); await sleep(4300); }
      else if (f.kind === 'pick') { e.show([], cellsOf(prev!.grid!, 'SCATTER')); sfx.win(true); await wait(1000); await pick(f, add); }
      if (!alive.current) { settle(); return false; }
      if (f.meter && model === 'castle') { setMeter(f.meter); if (f.meter.level > floors) { built += f.meter.level - floors; floors = f.meter.level; setTowers(built); try { localStorage.setItem(`castle:${game.id}`, String(built)); } catch { /* private mode */ } sfx.win(true); await announce({ title: 'Tower finished', value: 1, money: false, note: 'One more free spin' }, 1400); } }
      else if (f.meter) { setMeter(f.meter); if (f.levelUp) { sfx.win(true); await announce({ title: 'Upgrade', value: 1, money: false, note: 'One more free spin, and the lowest symbol now lands as the best one' }, 1500); } }
      if (f.monster) { setFoe(f.monster); if (f.monster.hit) { setHit((x) => x + 1); tone(110, 0.25, 'square', 0.1, 0, 60); } }
      if (f.kind !== 'pick' && f.kind !== 'kicks') pays(f);
      if (f.wins?.length) { e.show(f.wins.map((w) => ({ cells: w.cells, line: w.line }))); await wait(next?.kind === 'fall' ? (model === 'empire' || model === 'storm' ? 480 : 620) : next ? 1000 : 250); }
      else if (next && f.kind !== 'hold') await wait(220);
      if (f.grid) last.current = f.grid; prev = f.grid || f.kind === 'pick' || f.kind === 'hold' || f.kind === 'wheel' || f.kind === 'cash' ? { ...f, grid: f.grid ?? (prev as api.SlotFrameData | null)?.grid } : { ...prev!, level: undefined };
    }
    if (!alive.current) { settle(); return false; }
    setWin(res.payout); settle(); setHeld(null);
    const tier = winTier(res.payout, stake); const special = inFree || res.frames.some((f) => ['hold', 'pick', 'step', 'lift', 'kicks'].includes(f.kind));
    if (special && res.payout > 0) { setBurst((x) => ({ id: x.id + 1, power: 2 })); await announce({ title: inFree ? 'Free spins' : BIG[tier] || 'You win', value: res.payout, money: true, note: 'Total win' }, 3000); } else if (tier > 0) { await wait(500); setBurst((x) => ({ id: x.id + 1, power: 1 + tier })); await announce({ title: BIG[tier], value: res.payout, money: true }, 3400); }
    if (!alive.current) return false;
    if (res.frames.some((f) => f.kind === 'hold')) board.current?.set(last.current);
    setChosen(null); setOut(null); setHelp(null); board.current?.setStuck?.([]); board.current?.link?.([]); setFree(null); setMult(1); setMeter(null); setFoe(null); setSail(null); setScene(0); board.current?.setSwap({}); setBusy(false);
    return tier === 0 && !special;
  };

  const freeNote = freeNoteOf(game);

  const cash = (n: number) => money(Math.round(n * stake * 100) / 100, currency);
  const pic = (k: string) => icons[k] ?? '';
  const counts = Object.keys(game.paytable.S1).map(Number); const label = (n: number, i: number) => (GROUPS.has(model) ? (i === counts.length - 1 ? `${n}+` : counts[i + 1] - 1 === n ? `${n}` : `${n}-${counts[i + 1] - 1}`) : `${n}×`);
  const divide = game.lines; const fs = Object.entries(game.freeSpins);
  const paytable = (
    <>
      <h3>How it plays</h3><p>{howItPlays(game)}</p>
      <h3>Paytable</h3><p>Prizes at a bet of {money(stake, currency)}{divide > 1 ? ', per line' : GROUPS.has(model) ? ', by size of the group' : model === 'wheel' ? '' : ', per way'}</p>
      <div className="s2-grid">{[...KEYS].reverse().map((k) => <div key={k}><img src={pic(k)} alt="" /><dl>{[...counts].reverse().map((n) => <React.Fragment key={n}><dt>{label(n, counts.indexOf(n))}</dt><dd>{cash(game.paytable[k][n] / divide)}</dd></React.Fragment>)}</dl></div>)}</div>
      <div className="s2-rule"><img src={pic('WILD')} alt="Wild" /><p>{model === 'blast' ? `${game.wildName}: clears the 3 × 3 places around it.` : `${game.wildName}: the wild stands in for every normal symbol.`}</p></div>
      {model === 'blast' && <div className="s2-rule"><img src={pic('SCATTER')} alt="" /><p>{game.scatterName}: takes every piece of the most common colour.</p></div>}
      {fs.length > 0 && <div className="s2-rule"><img src={pic('SCATTER')} alt="Bonus" /><p>{game.scatterName}: {fs.map(([n, v]) => `${n} give ${v}`).join(', ')} free spins. {freeNote}.</p></div>}
      {rules.jackpots && <p>Jackpots: {Object.entries(rules.jackpots).map(([k, v]) => `${k} ${cash(v)}`).join(' · ')}</p>}
      {rules.wheel && <p>The wheel: {rules.wheel.map((v) => cash(v)).join(' · ')}. Every part has the same chance.</p>}
      {rules.bonusSpins > 0 && <p>{model === 'storm' ? `Three ${game.scatterName.toLowerCase()}s give ${rules.bonusSpins} free spins. ` : `${rules.bonusSpins} free spins. `}{freeNote}.</p>}
      {rules.prizes && <p>{model === 'pick' ? 'The twelve prizes (with three symbols):' : model === 'map' ? 'The islands:' : model === 'kicks' ? 'Goals in a row pay:' : model === 'tower' ? 'The ten floors:' : 'The four monsters:'} {rules.prizes.map((v) => cash(v)).join(' · ')}</p>}
      <p>Return to player: {game.rtp}% in the long run. The highest win of a round is limited by the house.</p>
      {game.lines > 1 && model !== 'twin' && <><h3>{game.lines} lines</h3><div className="s2-lines">{(game.paylines ?? []).map((l, i) => { const h = game.shape![0]; return <svg key={i} viewBox={`0 0 ${l.length * 22} ${h * 22}`} role="img" aria-label={`Line ${i + 1}`}>{l.flatMap((row, c) => Array.from({ length: h }, (_, r) => <rect key={`${c}${r}`} x={c * 22 + 2} y={r * 22 + 2} width="18" height="18" rx="5" fill={row === r ? '#ffc928' : 'rgba(255,255,255,.16)'} />))}</svg>; })}</div></>}
    </>
  );
  const plainBg = useMemo(() => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="none"><defs><radialGradient id="a" cx=".5" cy=".38" r=".8"><stop offset="0" stop-color="${mix(a, '#ffffff', 0.12)}"/><stop offset=".45" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient></defs><rect width="1600" height="900" fill="url(#a)"/></svg>`)}`, [a, b]);
  const wheel = rules.wheel?.map((v) => Math.round(v * stake * 100) / 100);
  return (
    <SlotFrame id={game.id} onRetry={() => { setMsg(''); setLoaded(0); setTries((x) => x + 1); }} name={game.name} logo={art?.logo ? artUrl(`/slots/sym/${game.id}/logo.${art.ext}`) : undefined} bg={art?.bg ? artUrl(`/slots/sym/${game.id}/bg${scene && art.keys.includes(`bg${scene}`) ? scene : ''}.${art.ext}`) : game.refit ? artUrl(`/slots/${game.id}.jpg`) : plainBg} softBg={game.refit && !art?.bg} wideBg={!game.refit || hasWideBg(game.id)} button={a} base={b} night={!!free}
      counter={lives !== null ? `Respins ${lives}` : free ? `Free spin ${free.n} / ${free.of}` : undefined} loaded={loaded} icons={['S6', 'WILD', 'S7', 'SCATTER', 'S5'].map(pic).filter(Boolean)} facts={modelFacts(game)}
      currency={currency} onCurrency={accountCurrency === 'BOTH' ? (c) => { setCurrency(c); setStake(stakes[c][3] ?? stakes[c][0]); setWin(0); setMsg(''); } : undefined}
      wallet={wallet} shown={held ?? wallet} stake={stake} onStake={setStake} stakes={stakes[currency]} maxStake={currency === 'EUR' ? 10000000 : 100000000}
      win={win} msg={msg} onMsg={setMsg} busy={busy} spin={spin} hurry={() => { speed.current = 2.6; board.current?.setSpeed(2.6); }} banner={banner} skipBanner={skip} burst={burst} paytable={paytable}>
      <div className={wheel ? 's2-split' : look?.lie ? `s2-full s2-lie-${look.lie}` : rules.jackpots ? 's2-full s2-side' : foe || model === 'tower' ? 's2-full s2-hunt' : 's2-full'}>{wheel && <Wheel segments={wheel} turn={turn} color={a} label={short} />}<canvas ref={canvas} role="img" aria-label="Board" /></div>
      {mult > 1 && <div className="s2-mult">×{mult}</div>}
      {rules.jackpots && <div className="s2-jack">{['GRAND', 'MAJOR', 'MINOR', 'MINI'].map((k) => <span key={k} data-k={k}>{k}<b>{short(rules.jackpots![k] * stake)}</b></span>)}</div>}
      {model === 'heads' && meter && <div className="s2-heads" role="img" aria-label={`${meter.got} of 7 heads cut`}>{Array.from({ length: 7 }, (_, i) => <img key={i} src={pic('S7')} alt="" className={i < meter.got ? 'cut' : ''} />)}</div>}
      {model === 'empire' && meter && <div className="s2-heads climb" role="img" aria-label={`Level ${meter.level + 1} of 3`}>{['Earth', 'Clouds', 'Throne'].map((n, i) => <span key={n} className={i <= meter.level ? 'on' : ''}>{n}</span>)}</div>}
      {model === 'castle' && !meter && towers > 0 && <div className="s2-meter"><img src={pic('SCATTER')} alt="" /><b>{towers} {towers === 1 ? 'tower' : 'towers'}</b></div>}
      {model === 'empire' && art?.keys.includes('L') && <><img className="s2-statue" src={artUrl(`/slots/sym/${game.id}/L.${art.ext}`)} alt="" /><img className="s2-statue r" src={artUrl(`/slots/sym/${game.id}/R.${art.ext}`)} alt="" /></>}
      {model === 'tower' && <ol className="s2-tower" aria-label="The tower">{[...rules.prizes!].map((v, i) => [v, i]).reverse().map(([v, i]) => <li key={i} className={`${lift !== null && i <= lift ? 'on' : ''}${lift === i ? ' at' : ''}${i === rules.prizes!.length - 1 ? ' top' : ''}`}>{i === rules.prizes!.length - 1 && <small>Jackpot</small>}<b>{short(v * stake)}</b>{lift === i && <img src={pic('WILD')} alt="The lift" />}</li>)}</ol>}
      {chosen && <div className="s2-tag"><img src={pic(chosen)} alt="" /><b>opens its reels</b></div>}
      {out !== null && <div className="s2-heads" role="img" aria-label={`${out} symbols gone`}>{KEYS.slice(0, 4).map((k, i) => <img key={k} src={pic(k)} alt="" className={i < out ? 'cut' : ''} />)}</div>}
      {help && <div className="s2-tag"><img src={pic(KEYS[6 - help.hero])} alt="" /><b>{['Wild symbols', 'A whole wild reel', 'Small ones become great', `Prize ×${help.mult}`][help.hero]}</b></div>}
      {kicks && <div className="s2-kicks" role="img" aria-label="Penalty kicks"><div className="s2-goal"><img key={kicks.shown} className={kicks.shown < kicks.goals.length ? (kicks.goals[kicks.shown] ? 'in' : 'off') : 'rest'} src={pic('S1')} alt="" /></div><ol>{kicks.goals.map((ok, i) => <li key={i} className={i < kicks.shown ? (ok ? 'in' : 'off') : ''}>{i < kicks.shown ? (ok ? short(kicks.prizes[i]) : '✕') : i + 1}</li>)}</ol></div>}
      {fairy && <img className="s2-fairy" src={pic('S7')} alt="" />}
      {foe && <div className="s2-foe" role="img" aria-label={`Monster, life ${foe.hp} of ${foe.max}`}><div key={hit} className={hit ? "hit" : ""}>{art && <img src={artUrl(`/slots/sym/${game.id}/M${foe.level + 1}.${art.ext}`)} alt="" />}</div><i><u style={{ width: `${(foe.hp / foe.max) * 100}%` }} /></i><b>{foe.hp} / {foe.max}</b></div>}
      {sail && <div className="s2-sail" onClick={(ev) => ev.stopPropagation()}><h4>{sail.left > 0 ? `Throw: ${sail.roll} · ${sail.left} left` : `Throw: ${sail.roll}`}</h4><ol>{sail.path.map((v, i) => <li key={i} className={`${i === sail.at ? 'at' : ''}${sail.seen.includes(i) ? ' seen' : ''}${i === sail.path.length - 1 ? ' end' : ''}`}><img src={pic(i === sail.path.length - 1 ? 'S6' : 'SCATTER')} alt="" /><b>{short(v)}</b>{i === sail.at && <img className="ship" src={pic('S7')} alt="The ship is here" />}</li>)}</ol></div>}
      {meter && model !== 'heads' && model !== 'empire' && <div className="s2-meter" role="img" aria-label={`Collected ${meter.got} of ${meter.need}`}><img src={pic('SCATTER')} alt="" /><i><u style={{ width: `${(meter.got / meter.need) * 100}%` }} /></i><b>{meter.level}</b></div>}
      {picks && <div className="s2-picks" onClick={(ev) => ev.stopPropagation()}><h4>{picks.open.length < picks.picks ? `Open ${picks.picks - picks.open.length}` : 'Your prizes'}</h4><div>{picks.prizes.map((_, i) => {
        const o = picks.open.indexOf(i); const rest = picks.prizes.map((_x, k) => k).filter((k) => !picks.open.includes(k)).indexOf(i); // unopened places show the rest of the shuffled list
        const v = o >= 0 ? picks.prizes[o] : picks.done ? picks.prizes[picks.picks + rest] : null;
        return <button type="button" key={i} disabled={o >= 0 || picks.open.length >= picks.picks} className={o >= 0 ? 'on' : v !== null ? 'rest' : ''} aria-label={v !== null ? money(v, currency) : `Place ${i + 1}`} onClick={() => pickAt.current?.(i)}>{v !== null ? <b>{short(v)}</b> : <img src={pic('SCATTER')} alt="" draggable={false} />}</button>;
      })}</div></div>}
    </SlotFrame>
  );
};
export default ModelSlot;
