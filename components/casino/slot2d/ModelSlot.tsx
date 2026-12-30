import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as api from '../../../services/api';
import { winTier } from '../BigWin';
import { sfx, tone } from '../slotSound';
import { useLiteMode } from '../../../utils/liteMode';
import { slotArtInfo, type ArtInfo } from '../slotArt';
import { artUrl } from '../artUrl';
import { Board, mix, type BoardStyle, type Coin } from './boardEngine';
import SlotFrame, { BIG, money, sleep, useBanner, type Cur } from './SlotFrame';

// The slots with another way to play (server/slots/models.js): falling groups, ways, coins, wheel, walking wilds, hidden prizes...
// The server draws the whole round as a list of frames; this screen plays them one after the other and adds nothing of its own.
const STYLE: Record<api.SlotModel, BoardStyle> = { cluster: 'cells', ways: 'pillars', diamond: 'steps', coins: 'vault', shifting: 'tall', wheel: 'windows', walking: 'frames', both: 'glass', collect: 'gauge', pick: 'stone', blast: 'candy' };
const KEYS = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'];
const shapeOf = (g: api.VideoSlotInfo) => g.shape ?? [3, 5, 6, 4, 6, 2];
const idle = (g: api.VideoSlotInfo) => shapeOf(g).map((h, c) => Array.from({ length: h }, (_, r) => KEYS[(c * 3 + r * 2) % 7]));

export const modelFacts = (g: api.VideoSlotInfo): string[] => {
  const s = g.shape; const size = s ? (new Set(s).size > 1 ? s.join('-') : `${s.length} × ${s[0]}`) : `${g.reels} × 2-6`;
  const how: Record<api.SlotModel, string[]> = {
    cluster: ['Groups of 5+', 'Falling symbols'], ways: ['1024 ways', 'No lines'], diamond: ['720 ways', 'No lines'], coins: [`${g.lines} lines`, 'Four jackpots'], shifting: ['Up to 46,656 ways', 'Reels change every spin'],
    wheel: ['One line', 'Prize wheel'], walking: [`${g.lines} lines`, 'Walking wilds'], both: [`${g.lines} lines`, 'Pays from both sides'], collect: [`${g.lines} lines`, 'Collect and upgrade'], pick: [`${g.lines} lines`, 'Open 3 of 12'],
    blast: ['Groups of 5+', 'Bombs and colour balls'],
  };
  return [size, ...how[g.model!]];
};

/** Until a game has its pictures, its symbols are drawn as characters. */
const drawn = (text: string) => {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256; const k = c.getContext('2d')!; k.font = '190px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'; k.textAlign = 'center'; k.textBaseline = 'middle';
  k.shadowColor = 'rgba(0,0,0,.55)'; k.shadowBlur = 14; k.shadowOffsetY = 6; k.fillStyle = '#fff'; k.fillText(text, 128, 140); return c;
};
const picture = (src: string) => new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('The pictures of the game did not load. Please open it again.')); i.src = src; });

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
  const [loaded, setLoaded] = useState(0);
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
  const [burst, setBurst] = useState({ id: 0, power: 0 });
  const { banner, announce, skip } = useBanner();
  const lite = useLiteMode();
  const canvas = useRef<HTMLCanvasElement>(null);
  const board = useRef<Board | null>(null);
  const last = useRef(idle(game));
  const alive = useRef(true); const running = useRef(false); const speed = useRef(1);
  const pickAt = useRef<((i: number) => void) | null>(null);
  const rules = game.rules!; const model = game.model!; const [a, b] = game.color;
  const short = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: n < 10 ? 2 : n < 100 ? 1 : 0 });

  useEffect(() => {
    alive.current = true; let off = false; let ro: ResizeObserver | undefined; let n = 0; const names = Object.keys(game.symbols);
    slotArtInfo(game.id).then(async (info) => {
      const pics = Object.fromEntries(await Promise.all(names.map(async (k): Promise<[string, HTMLImageElement | HTMLCanvasElement]> => { const p = info?.keys.includes(k) ? await picture(artUrl(`/slots/sym/${game.id}/${k}.${info.ext}`)) : drawn(game.symbols[k]); n += 1; if (!off) setLoaded(n / (names.length + 1)); return [k, p]; })));
      if (off || !canvas.current) return;
      setArt(info); setIcons(Object.fromEntries(Object.entries(pics).map(([k, p]) => [k, p instanceof HTMLCanvasElement ? p.toDataURL() : p.src])));
      const e = new Board(canvas.current, pics, last.current, {
        style: STYLE[model], color: game.color, lite, coinText: (c: Coin) => c.jackpot ?? short(c.value), captions: model === 'blast' ? {} : { WILD: 'WILD', ...(model === 'coins' ? {} : { SCATTER: model === 'wheel' ? 'WHEEL' : 'BONUS' }) },
        onStop: (_, col) => { if (col.includes('SCATTER')) tone(880, 0.22, 'triangle', 0.08); else sfx.stop(); },
      });
      board.current = e; ro = new ResizeObserver(() => e.resize()); ro.observe(canvas.current); void e.warm().then(() => { if (!off) setLoaded(1); });
    }).catch((e) => setMsg(e.message));
    return () => { off = true; alive.current = false; ro?.disconnect(); board.current?.destroy(); board.current = null; pickAt.current?.(-1); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, lite]);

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

  const spin = async (quick: boolean): Promise<boolean> => {
    const e = board.current; if (running.current || !e) return false;
    running.current = true; speed.current = quick ? 2.6 : 1; e.setSpeed(speed.current);
    setBusy(true); setMsg(''); setWin(0); setMult(1); setTurn(null); setHeld(Math.round((wallet - stake) * 100) / 100); e.start(); sfx.spin();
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
    let prev: api.SlotFrameData | null = null; let inFree = false;
    for (let i = 0; i < res.frames.length; i += 1) {
      const f = res.frames[i]; const next = res.frames[i + 1];
      if (!alive.current) { settle(); return false; }
      if (f.free && !inFree) {
        inFree = true; const g = prev!.grid!; e.show([], cellsOf(g, 'SCATTER')); sfx.win(true); await wait(1100);
        await announce({ title: 'Free spins', value: f.free.of, money: false, note: freeNote }, 2600); if (model === 'collect') setMeter({ got: 0, need: rules.need, level: 0 });
      }
      if (f.free) setFree(f.free);
      setMult(f.mult ?? 1);
      if (f.kind === 'spin') { if (i > 0) { e.start(); sfx.spin(); await wait(380); } await e.stop(f.grid!, f.coins); }
      else if (f.kind === 'fall') { if (prev!.blasts) { tone(90, 0.35, 'sawtooth', 0.12, 0, 40); await e.blast(prev!.blasts); } await e.fall(f.grid!, f.drop!, prev!.gone ?? prev!.wins!.flatMap((w) => w.cells)); sfx.stop(); }
      else if (f.kind === 'walk') { tone(420, 0.3, 'triangle', 0.06, 0, 640); await e.walk(f.grid!, f.moved!); }
      else if (f.kind === 'hold') {
        if (prev!.kind !== 'hold') { sfx.win(true); e.show([], prev!.coins!.map((c): [number, number] => [c.c, c.r])); await wait(900); await announce({ title: 'Hold the coins', value: 3, money: false, note: 'Respins. Every new coin gives the three back' }, 2300); e.startHold(); }
        setLives(f.lives!); await e.land(f.coins!); if (f.coins!.length) tone(990, 0.2, 'triangle', 0.09); await wait(260);
        if (f.end) { if (f.grand) await announce({ title: 'Grand jackpot', value: f.grand, money: true, note: 'The whole board is full' }, 3200); await wait(500); setLives(null); }
      } else if (f.kind === 'wheel') { e.show([], cellsOf(prev!.grid!, 'SCATTER')); await wait(500); setTurn({ index: f.index!, id: i }); for (let k = 0; k < 16; k += 1) tone(700, 0.03, 'square', 0.03, (k * k * 0.014)); await sleep(4300); }
      else if (f.kind === 'pick') { e.show([], cellsOf(prev!.grid!, 'SCATTER')); sfx.win(true); await wait(1000); await pick(f, add); }
      if (!alive.current) { settle(); return false; }
      if (f.meter) { setMeter(f.meter); if (f.levelUp) { sfx.win(true); await announce({ title: 'Upgrade', value: 1, money: false, note: 'One more free spin, and the lowest symbol now lands as the best one' }, 1500); } }
      if (f.kind !== 'pick') pays(f);
      if (f.wins?.length) { e.show(f.wins.map((w) => ({ cells: w.cells, line: w.line }))); await wait(next?.kind === 'fall' ? 620 : next ? 1000 : 250); }
      else if (next && f.kind !== 'hold') await wait(220);
      if (f.grid) { last.current = f.grid; } prev = f;
    }
    if (!alive.current) { settle(); return false; }
    setWin(res.payout); settle(); setHeld(null);
    const tier = winTier(res.payout, stake); const special = inFree || res.frames.some((f) => f.kind === 'hold' || f.kind === 'pick');
    if (special && res.payout > 0) { setBurst((x) => ({ id: x.id + 1, power: 2 })); await announce({ title: inFree ? 'Free spins' : BIG[tier] || 'You win', value: res.payout, money: true, note: 'Total win' }, 3000); } else if (tier > 0) { await wait(500); setBurst((x) => ({ id: x.id + 1, power: 1 + tier })); await announce({ title: BIG[tier], value: res.payout, money: true }, 3400); }
    if (!alive.current) return false;
    if (res.frames.some((f) => f.kind === 'hold')) board.current?.set(last.current);
    setFree(null); setMult(1); setMeter(null); setBusy(false);
    return tier === 0 && !special;
  };

  const freeNote = { cluster: 'Every fall raises the multiplier', ways: '', diamond: '', shifting: '', both: '', coins: '', wheel: '', pick: '', blast: '', walking: '', collect: `Every ${rules.need} ${game.scatterName.toLowerCase()}s collected upgrade a symbol` }[model]
    || [game.freeSpinMultiplier > 1 ? `Prizes ×${game.freeSpinMultiplier}` : '', rules.wildDouble ? 'Wins with a wild pay double' : '', rules.freeRise ? 'Every win raises the multiplier' : '', rules.freeWildReel !== null ? 'The middle reel is all wild' : ''].filter(Boolean).join(' · ');

  const cash = (n: number) => money(Math.round(n * stake * 100) / 100, currency);
  const pic = (k: string) => icons[k] ?? '';
  const counts = Object.keys(game.paytable.S1).map(Number); const label = (n: number, i: number) => (model === 'cluster' || model === 'blast' ? (i === counts.length - 1 ? `${n}+` : `${n}-${counts[i + 1] - 1}`) : `${n}×`);
  const how: Record<api.SlotModel, string> = {
    cluster: `Five or more equal symbols that touch each other (side by side or above) pay. They disappear, the others fall and new ones drop in, as long as there are wins.${rules.baseRise ? ' Every fall raises the multiplier by one, in normal spins too.' : ''}`,
    ways: 'There are no lines: equal symbols on neighbouring reels from the left pay in any row. The prize is multiplied by the number of ways (the symbols on each reel multiplied).', diamond: 'The reels have 3, 4, 5, 4 and 3 places. Equal symbols on neighbouring reels from the left pay in any row; the prize is multiplied by the number of ways.',
    shifting: 'Every spin each reel shows 2 to 6 symbols. Equal symbols on neighbouring reels from the left pay in any row; the prize is multiplied by the number of ways.',
    coins: `Six or more coins stay on the board and start the respins. You have three; every new coin gives the three back. At the end all coins are paid. A full board adds the GRAND jackpot.`,
    wheel: `Three equal symbols on the line pay. The ${game.scatterName.toLowerCase()} on the third reel turns the wheel, and the wheel always pays.`,
    walking: 'A wild stays, walks one reel to the left and gives a respin, until it has left the reels.', both: 'Lines pay from the left and from the right. A wild opens over its whole reel.',
    collect: `In the free spins every ${game.scatterName.toLowerCase()} is collected. Each ${rules.need} of them turn the lowest symbol into the best one and add a free spin.`,
    pick: 'Three or more open a scene with twelve hidden prizes, and you open three of them. Four symbols double the prizes, five triple them. The prizes are shuffled, so every place has the same chance.',
    blast: `Five or more equal pieces that touch each other pay, disappear, and new ones fall in. A bomb beside a winning group clears the places around it. A colour ball takes every piece of the most common colour, and they are paid too. Every fall raises the multiplier by one, up to ×${rules.maxMult}.`,
  };
  const divide = game.model === 'coins' || ['walking', 'both', 'collect', 'pick', 'wheel'].includes(model) ? game.lines : 1; const fs = Object.entries(game.freeSpins);
  const paytable = (
    <>
      <h3>How it plays</h3><p>{how[model]}</p>
      <h3>Paytable</h3><p>Prizes at a bet of {money(stake, currency)}{divide > 1 ? ', per line' : model === 'cluster' || model === 'blast' ? ', by size of the group' : model === 'wheel' ? '' : ', per way'}</p>
      <div className="s2-grid">{[...KEYS].reverse().map((k) => <div key={k}><img src={pic(k)} alt="" /><dl>{[...counts].reverse().map((n) => <React.Fragment key={n}><dt>{label(n, counts.indexOf(n))}</dt><dd>{cash(game.paytable[k][n] / divide)}</dd></React.Fragment>)}</dl></div>)}</div>
      <div className="s2-rule"><img src={pic('WILD')} alt="Wild" /><p>{model === 'blast' ? `${game.wildName}: clears the 3 × 3 places around it.` : `${game.wildName}: the wild stands in for every normal symbol.`}</p></div>
      {model === 'blast' && <div className="s2-rule"><img src={pic('SCATTER')} alt="" /><p>{game.scatterName}: takes every piece of the most common colour.</p></div>}
      {fs.length > 0 && <div className="s2-rule"><img src={pic('SCATTER')} alt="Bonus" /><p>{game.scatterName}: {fs.map(([n, v]) => `${n} give ${v}`).join(', ')} free spins. {freeNote}.</p></div>}
      {rules.jackpots && <p>Jackpots: {Object.entries(rules.jackpots).map(([k, v]) => `${k} ${cash(v)}`).join(' · ')}</p>}
      {rules.wheel && <p>The wheel: {rules.wheel.map((v) => cash(v)).join(' · ')}. Every part has the same chance.</p>}
      {rules.prizes && <p>The twelve prizes (with three symbols): {rules.prizes.map((v) => cash(v)).join(' · ')}</p>}
      <p>Return to player: {game.rtp}% in the long run. The highest win of a round is limited by the house.</p>
      {game.lines > 1 && <><h3>{game.lines} lines</h3><div className="s2-lines">{(game.paylines ?? []).map((l, i) => { const h = game.shape![0]; return <svg key={i} viewBox={`0 0 ${l.length * 22} ${h * 22}`} role="img" aria-label={`Line ${i + 1}`}>{l.flatMap((row, c) => Array.from({ length: h }, (_, r) => <rect key={`${c}${r}`} x={c * 22 + 2} y={r * 22 + 2} width="18" height="18" rx="5" fill={row === r ? '#ffc928' : 'rgba(255,255,255,.16)'} />))}</svg>; })}</div></>}
    </>
  );
  const plainBg = useMemo(() => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="none"><defs><radialGradient id="a" cx=".5" cy=".38" r=".8"><stop offset="0" stop-color="${mix(a, '#ffffff', 0.12)}"/><stop offset=".45" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient></defs><rect width="1600" height="900" fill="url(#a)"/></svg>`)}`, [a, b]);
  const wheel = rules.wheel?.map((v) => Math.round(v * stake * 100) / 100);
  return (
    <SlotFrame name={game.name} logo={art?.logo ? artUrl(`/slots/sym/${game.id}/logo.${art.ext}`) : undefined} bg={art?.bg ? artUrl(`/slots/sym/${game.id}/bg.${art.ext}`) : plainBg} wideBg button={a} base={b} night={!!free}
      counter={lives !== null ? `Respins ${lives}` : free ? `Free spin ${free.n} / ${free.of}` : undefined} loaded={loaded} icons={['S6', 'WILD', 'S7', 'SCATTER', 'S5'].map(pic).filter(Boolean)} facts={modelFacts(game)}
      currency={currency} onCurrency={accountCurrency === 'BOTH' ? (c) => { setCurrency(c); setStake(stakes[c][3] ?? stakes[c][0]); setWin(0); setMsg(''); } : undefined}
      wallet={wallet} shown={held ?? wallet} stake={stake} onStake={setStake} stakes={stakes[currency]} maxStake={currency === 'EUR' ? 10000000 : 100000000}
      win={win} msg={msg} onMsg={setMsg} busy={busy} spin={spin} hurry={() => { speed.current = 2.6; board.current?.setSpeed(2.6); }} banner={banner} skipBanner={skip} burst={burst} paytable={paytable}>
      <div className={wheel ? 's2-split' : rules.jackpots ? 's2-full s2-side' : 's2-full'}>{wheel && <Wheel segments={wheel} turn={turn} color={a} label={short} />}<canvas ref={canvas} role="img" aria-label="Board" /></div>
      {mult > 1 && <div className="s2-mult">×{mult}</div>}
      {rules.jackpots && <div className="s2-jack">{['GRAND', 'MAJOR', 'MINOR', 'MINI'].map((k) => <span key={k} data-k={k}>{k}<b>{short(rules.jackpots![k] * stake)}</b></span>)}</div>}
      {meter && <div className="s2-meter" role="img" aria-label={`Collected ${meter.got} of ${meter.need}`}><img src={pic('SCATTER')} alt="" /><i><u style={{ width: `${(meter.got / meter.need) * 100}%` }} /></i><b>{meter.level}</b></div>}
      {picks && <div className="s2-picks" onClick={(ev) => ev.stopPropagation()}><h4>{picks.open.length < picks.picks ? `Open ${picks.picks - picks.open.length}` : 'Your prizes'}</h4><div>{picks.prizes.map((_, i) => {
        const o = picks.open.indexOf(i); const rest = picks.prizes.map((_x, k) => k).filter((k) => !picks.open.includes(k)).indexOf(i); // unopened places show the rest of the shuffled list
        const v = o >= 0 ? picks.prizes[o] : picks.done ? picks.prizes[picks.picks + rest] : null;
        return <button type="button" key={i} disabled={o >= 0 || picks.open.length >= picks.picks} className={o >= 0 ? 'on' : v !== null ? 'rest' : ''} aria-label={v !== null ? money(v, currency) : `Place ${i + 1}`} onClick={() => pickAt.current?.(i)}>{v !== null ? <b>{short(v)}</b> : <img src={pic('SCATTER')} alt="" draggable={false} />}</button>;
      })}</div></div>}
    </SlotFrame>
  );
};
export default ModelSlot;
