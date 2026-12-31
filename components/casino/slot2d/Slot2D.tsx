import React, { useEffect, useRef, useState } from 'react';
import * as api from '../../../services/api';
import { winTier } from '../BigWin';
import { sfx, tone } from '../slotSound';
import { cue } from '../slotAudio';
import { useLiteMode } from '../../../utils/liteMode';
import { slotArtInfo, type ArtInfo } from '../slotArt';
import { slotTheme, THEME_LOOK, captionsOf, zoomOf, isFree, hasWideBg } from '../slotThemes';
import { artUrl } from '../artUrl';
import { loadPicture } from './pictures';
import { SlotReels } from './reelEngine';
import SlotFrame, { BIG, money, sleep, useBanner, type Cur } from './SlotFrame';

// Every video slot (3 to 7 reels, 3 to 5 rows): its pictures come from public/slots/sym/<game id>, its colours from slotThemes.ts. The result,
// the stake and the prize are the server's (POST /casino/slot-games/<id>/spin); this screen only plays the round it gets back.
const idleGrid = (game: api.VideoSlotInfo) => { const base = Object.keys(game.symbols).filter((k) => k !== 'WILD' && k !== 'SCATTER'); return Array.from({ length: game.reels ?? 5 }, (_, r) => Array.from({ length: game.rows ?? 3 }, (_x, row) => base[(r * 3 + row * 2) % base.length])); };
// Lines of the classic 5 x 10 layout, for a game that does not send its own.
const PAYLINES = [[1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [2, 2, 2, 2, 2], [0, 1, 2, 1, 0], [2, 1, 0, 1, 2], [0, 0, 1, 2, 2], [2, 2, 1, 0, 0], [1, 0, 0, 0, 1], [1, 2, 2, 2, 1], [0, 1, 1, 1, 0]];

const loadImages = (names: string[], url: (n: string) => string, onOne: () => void, live: () => boolean) => Promise.all(names.map(async (n): Promise<[string, HTMLImageElement]> => { const i = await loadPicture(url(n), live); onOne(); return [n, i]; })).then((l) => Object.fromEntries(l));

interface Props {
  game: api.VideoSlotInfo; stakes: { ALL: number[]; EUR: number[] }; balance: number; balanceEur: number;
  accountCurrency?: 'ALL' | 'EUR' | 'BOTH'; onBalances?: (lek: number, eur: number) => void;
  /** Another way to play a round (Super Slots has its own endpoint). */
  play?: (stake: number, currency: Cur) => Promise<api.SlotRound>;
  /** Pictures that are not in public/slots/sym. */
  pictures?: { url: (name: string) => string; logo: string; bg: string };
  /** Extra line of the rules. */
  note?: string; maxStake?: number;
}

const Slot2D: React.FC<Props> = ({ game, stakes, balance, balanceEur, accountCurrency = 'BOTH', onBalances, play, pictures, note, maxStake }) => {
  const [currency, setCurrency] = useState<Cur>(accountCurrency === 'EUR' ? 'EUR' : 'ALL');
  const [stake, setStake] = useState(stakes[currency][3] ?? stakes[currency][0]);
  const [loaded, setLoaded] = useState(0); const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState<number | null>(null); // the balance on screen while a round plays (stake already off, prize not on yet)
  const [win, setWin] = useState(0);
  const [msg, setMsg] = useState('');
  const [free, setFree] = useState<{ n: number; of: number } | null>(null);
  const [burst, setBurst] = useState({ id: 0, power: 0 });
  const [art, setArt] = useState<ArtInfo | null>(null);
  const { banner, announce, skip } = useBanner();
  const lite = useLiteMode();
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<SlotReels | null>(null);
  const shown = useRef<string[][]>(idleGrid(game));
  const alive = useRef(true);
  const running = useRef(false); // guards against two spins from two quick taps, before React has drawn `busy`

  const lines = game.paylines ?? PAYLINES;
  const reels = game.reels ?? 5; const rows = game.rows ?? 3;
  const url = pictures?.url ?? ((name: string) => artUrl(`/slots/sym/${game.id}/${name}.${art?.ext ?? 'webp'}`));
  const look = THEME_LOOK[slotTheme(game.id)];
  useEffect(() => {
    alive.current = true; let off = false; let ro: ResizeObserver | undefined; let n = 0;
    const names = Object.keys(game.symbols);
    (pictures ? Promise.resolve(null) : slotArtInfo(game.id)).then((info) => {
      if (!off) setArt(info);
      return loadImages(names, pictures?.url ?? ((k) => artUrl(`/slots/sym/${game.id}/${k}.${info?.ext ?? 'webp'}`)), () => { n += 1; if (!off) setLoaded((n / (names.length + 1))); }, () => !off);
    }).then((img) => {
      if (off || !canvas.current) return;
      const e = new SlotReels(canvas.current, img, shown.current, lines, lite, { body: look.body, button: look.button, reel: look.reel, zoom: zoomOf(game.id), captions: captionsOf(game.id), free: !!pictures || isFree(game.id), boost: game.boost }, {
        onReelStop: (r, col) => { sfx.stop(r); if (col.includes('SCATTER')) { if (!cue('scatter')) { tone(880, 0.25, 'triangle', 0.09); tone(1320, 0.3, 'triangle', 0.07, 0.08); } } else if (col.includes('WILD')) cue('wild'); },
        onTease: () => { if (!cue('feature')) for (let i = 0; i < 14; i += 1) tone(240 + i * 34, 0.1, 'sawtooth', 0.025, i * 0.12); },
      });
      engine.current = e; ro = new ResizeObserver(() => e.resize()); ro.observe(canvas.current); void e.warm().then(() => { if (!off) setLoaded(1); });
    }).catch((e) => { if (!off) setMsg(e.message); });
    return () => { off = true; alive.current = false; ro?.disconnect(); engine.current?.destroy(); engine.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, lite, tries]);

  const wallet = currency === 'EUR' ? balanceEur : balance;

  const spin = async (fast: boolean): Promise<boolean> => {
    const e = engine.current;
    if (running.current || !e) return false;
    running.current = true;
    setBusy(true); setMsg(''); setWin(0); setHeld(Math.round((wallet - stake) * 100) / 100);
    e.setFast(fast); e.start(); sfx.spin();
    const before = shown.current;
    let res: api.SlotRound;
    try {
      [res] = await Promise.all([play ? play(stake, currency) : api.casinoSlotSpin(game.id, stake, currency), sleep(fast ? 180 : 520)]);
    } catch (err: any) {
      if (alive.current) { e.reset(before); setMsg(err?.message || 'Connection problem. Please try again.'); setHeld(null); setBusy(false); }
      running.current = false; return false;
    }
    // The round is settled on the server whatever happens to this screen, so the wallet is always passed on.
    const settle = () => { if (res.balance !== undefined) onBalances?.(res.balance, res.balanceEur ?? balanceEur); };
    let sum = 0;
    for (let i = 0; i < res.spins.length; i += 1) {
      const sp = res.spins[i];
      if (i > 0) { setFree({ n: i, of: res.spins.length - 1 }); e.setFast(fast); e.start(); sfx.spin(); await sleep(fast ? 160 : 420); }
      await e.stop(sp.grid, sp.boost);
      if (!alive.current) { settle(); return false; }
      shown.current = sp.grid;
      const trigger = !sp.free && sp.scatters >= 3;
      if (sp.wins.length || trigger) e.showWins(sp.wins, sp.grid, trigger, sp.boost);
      if (sp.win > 0) {
        sum += sp.win; setWin(Math.round(sum * 100) / 100); sfx.win(sp.win >= stake * 3);
        if (sp.win >= stake * 2) setBurst((b) => ({ id: b.id + 1, power: Math.min(3, sp.win / stake / 6 + 0.5) }));
      }
      if (trigger && res.freeSpins > 0) {
        await sleep(fast ? 500 : 1300); sfx.win(true);
        await announce({ title: 'Free spins', value: res.freeSpins, money: false, note: `Line prizes ×${game.freeSpinMultiplier}` }, 2600);
        if (!alive.current) { settle(); return false; }
        e.setNight(true); setFree({ n: 0, of: res.freeSpins });
      } else if (res.spins.length > 1) await sleep(sp.win > 0 ? (fast ? 450 : 1100) : 250);
      if (!alive.current) { settle(); return false; }
    }
    setWin(res.payout); settle(); setHeld(null);
    const tier = winTier(res.payout, stake);
    if (res.freeSpins > 0) { await sleep(400); setBurst((b) => ({ id: b.id + 1, power: 2 })); await announce({ title: 'Free spins', value: res.payout, money: true, note: 'Total win' }, 3000); e.setNight(false); setFree(null); }
    else if (tier > 0) { await sleep(fast ? 300 : 700); setBurst((b) => ({ id: b.id + 1, power: 1 + tier })); await announce({ title: BIG[tier], value: res.payout, money: true }, 3400); }
    running.current = false;
    if (!alive.current) return false;
    setBusy(false);
    return tier === 0 && res.freeSpins === 0; // autoplay ends on a big moment, so the player sees it
  };

  const kinds = Object.keys(game.paytable).sort((a, b) => game.paytable[b][reels] - game.paytable[a][reels] || (a === 'WILD' ? -1 : 0));
  const plain = kinds.filter((k) => k !== 'WILD');
  const counts = Array.from({ length: reels - 2 }, (_, i) => reels - i);
  const cash = (n: number) => money(Math.round(n * 100) / 100, currency);
  const has = (k: string) => k in game.symbols;
  const top = game.boost ? game.boost[game.boost.length - 1] : 0;
  const facts = [`${reels} × ${rows}`, `${game.lines} ${game.lines === 1 ? 'line' : 'lines'}`, ...(top ? [`Boost up to ×${top}`] : []), ...(has('SCATTER') ? [`Free spins ×${game.freeSpinMultiplier}`] : []), ...(game.wildExpand ? ['Expanding wild'] : [])];

  const paytable = (
    <>
      <h3>Paytable</h3><p>Prizes for equal symbols on a line, from the left, at a bet of {money(stake, currency)}</p>
      <div className="s2-grid">
        {kinds.map((k) => <div key={k}><img src={url(k)} alt="" /><dl>{counts.map((n) => <React.Fragment key={n}><dt>{n}×</dt><dd>{cash((game.paytable[k][n] * stake) / game.lines)}</dd></React.Fragment>)}</dl></div>)}
      </div>
      {note && <p>{note}</p>}
      {has('WILD') && <div className="s2-rule"><img src={url('WILD')} alt="Wild" /><p>The wild stands in for every symbol except the scatter.{game.wildExpand ? ' It spreads over its whole reel.' : ''}</p></div>}
      {has('SCATTER') && <div className="s2-rule"><img src={url('SCATTER')} alt="Scatter" /><p>Three or more scatters anywhere start the free spins, where line prizes are ×{game.freeSpinMultiplier}: {[...counts].reverse().map((n) => `${n} pay ${cash(game.scatterPay[n] * stake)} + ${game.freeSpins[n]} spins`).join(' · ')}.</p></div>}
      {top > 0 && <p>The golden reel on the right is the boost reel: the number in its middle multiplies the line prizes of that spin (up to ×{top}). It does not multiply the scatter prize.</p>}
      <h3>{game.lines} pay {game.lines === 1 ? 'line' : 'lines'}</h3>
      <div className="s2-lines">{lines.map((l, i) => <svg key={i} viewBox={`0 0 ${reels * 22} ${rows * 22}`} role="img" aria-label={`Line ${i + 1}`}>{l.flatMap((_, r) => Array.from({ length: rows }, (_x, row) => <rect key={`${r}${row}`} x={r * 22 + 2} y={row * 22 + 2} width="18" height="18" rx="5" fill={l[r] === row ? '#ffc928' : 'rgba(255,255,255,.16)'} />))}</svg>)}</div>
    </>
  );

  return (
    <SlotFrame id={game.id} onRetry={() => { setMsg(''); setLoaded(0); setTries((x) => x + 1); }} name={game.name} logo={pictures?.logo ?? (art?.logo ? url('logo') : undefined)} bg={pictures?.bg ?? (art?.bg ? url('bg') : artUrl(`/slots/${game.id}.jpg`))} softBg={!pictures && !art?.bg} wideBg={hasWideBg(game.id)}
      button={look.button} base={game.color[1]} night={!!free} counter={free && free.n > 0 ? `Free spin ${free.n} / ${free.of} · ×${game.freeSpinMultiplier}` : undefined}
      loaded={loaded} icons={[plain[1], has('WILD') ? 'WILD' : plain[4], plain[0], has('SCATTER') ? 'SCATTER' : plain[3], plain[2]].map(url)} facts={facts}
      currency={currency} onCurrency={accountCurrency === 'BOTH' && !play ? (c) => { setCurrency(c); setStake(stakes[c][3] ?? stakes[c][0]); setWin(0); setMsg(''); } : undefined}
      wallet={wallet} shown={held ?? wallet} stake={stake} onStake={setStake} stakes={stakes[currency]} maxStake={maxStake ?? (currency === 'EUR' ? 10000000 : 100000000)}
      win={win} msg={msg} onMsg={setMsg} busy={busy} spin={spin} hurry={() => engine.current?.hurry()} banner={banner} skipBanner={skip} burst={burst} paytable={paytable}>
      <canvas ref={canvas} role="img" aria-label="Reels" />
    </SlotFrame>
  );
};

export default Slot2D;
