import React, { useEffect, useRef, useState } from 'react';
import 'pixi.js/unsafe-eval'; // the site's security policy forbids eval; this makes PixiJS work without it
import { Application, Assets, Rectangle, Texture } from 'pixi.js';
import { ReelSetBuilder, SpeedPresets, SpriteSymbol } from 'pixi-reels';
import FunBet from './FunBet';
import { fmtCoins, getCoins, setCoins } from './coins';
import { GEMS, GEM_WEIGHTS, GemId, gemPay, refillGems, scoreGems, spinGems } from './funMath';

// Reels by github.com/schmooky/pixi-reels (MIT). The set follows its "first cascade slot" guide.
const CELL = 96; const GAP = 6; const W = 6 * (CELL + GAP) - GAP; const H = 5 * (CELL + GAP) - GAP;
const src = (g: GemId) => `/slots/sym/diamond-rush/${g}.webp`;
const build = (app: Application, textures: Record<string, Texture>) => new ReelSetBuilder()
  .reels(6).visibleCells(5).symbolSize(CELL, CELL).symbolGap(GAP, GAP)
  .symbols((r) => { for (const id of GEMS) r.register(id, SpriteSymbol, { textures }); })
  .weights({ ...GEM_WEIGHTS }).speed('normal', SpeedPresets.NORMAL)
  .tumble({ fall: { duration: 280, ease: 'sine.in', cellStagger: 30 }, dropIn: { duration: 420, ease: 'back.out(1.6)', cellStagger: 40, distance: 'perHole' } })
  .ticker(app.ticker).build();

const GemCascade: React.FC = () => {
  const host = useRef<HTMLDivElement>(null);
  const set = useRef<ReturnType<typeof build> | null>(null);
  const alive = useRef(true);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [bet, setBet] = useState(100);
  const [busy, setBusy] = useState(false);
  const [won, setWon] = useState(0);
  const [msg, setMsg] = useState('3 or more in a row from the left burst, and new gems fall in.');

  useEffect(() => {
    alive.current = true; let gone = false; let app: Application | null = null;
    (async () => {
      const a = new Application();
      await a.init({ width: W, height: H, backgroundAlpha: 0, antialias: true, preference: 'webgl', resolution: Math.min(2, window.devicePixelRatio || 1) });
      if (gone) { a.destroy(true); return; }
      app = a;
      Assets.setPreferences({ preferWorkers: false });
      const loaded = await Promise.all(GEMS.map((g) => Assets.load<Texture>(src(g))));
      if (gone) return;
      set.current = build(a, Object.fromEntries(GEMS.map((g, i) => [g, loaded[i]])));
      a.stage.addChild(set.current); a.stage.hitArea = new Rectangle(0, 0, W, H);
      a.canvas.style.cssText = 'width:100%;height:auto;display:block'; a.canvas.setAttribute('aria-label', 'Gem board');
      host.current?.replaceChildren(a.canvas); setState('ready');
    })().catch((e) => { console.error(e); if (!gone) setState('error'); });
    return () => { gone = true; alive.current = false;
      // The reels go first: they still use the app's ticker, which app.destroy() removes.
      try { set.current?.destroy(); app?.destroy(true, { children: true }); } catch (e) { console.warn('Gem Cascade cleanup', e); }
      set.current = null;
    };
  }, []);

  const play = async () => {
    const reels = set.current; if (!reels || busy || getCoins() < bet) return;
    setBusy(true); setWon(0); setMsg('Good luck!');
    // The whole round is drawn first, so leaving in the middle never loses a win.
    const grids: string[][][] = [spinGems()]; let mult = 0;
    for (;;) { const s = scoreGems(grids[grids.length - 1]); if (!s.cells.length) break; mult += s.mult; grids.push(refillGems(grids[grids.length - 1], s.cells)); }
    const pay = Math.round(bet * mult);
    setCoins(getCoins() - bet + pay);
    try {
      reels.setDropOrder('ltr');
      const done = reels.spin(); reels.setResult(grids[0].map((visible) => ({ visible }))); await done;
      reels.setDropOrder('all'); let step = 0; let shown = 0;
      await reels.runCascade({
        detectWinners: (g) => scoreGems(g).cells,
        nextGrid: async () => { shown += Math.round(bet * scoreGems(grids[step]).mult); step += 1; if (alive.current) { setWon(shown); setMsg(`Cascade ${step}`); } return grids[step].map((visible) => ({ visible })); },
      });
    } catch (e) { if (alive.current) console.error(e); }
    if (!alive.current) return;
    setWon(pay); setMsg(pay ? `${grids.length - 1} cascade${grids.length > 2 ? 's' : ''}` : 'No win this time.'); setBusy(false);
  };

  return (
    <div className="max-w-2xl mx-auto">
      <div className="rounded-2xl p-2 sm:p-4 border border-sky-400/40" style={{ background: '#06122b url(/slots/sym/diamond-rush/bg.webp) center/cover' }}>
        <div ref={host} style={{ aspectRatio: `${W} / ${H}` }} />
      </div>
      {state === 'loading' && <p className="text-center text-sm text-slate-300 mt-3">Loading…</p>}
      {state === 'error' && <p className="text-center text-sm text-rose-300 mt-3">This game needs WebGL, which this browser does not offer.</p>}
      <div className="text-center mt-3 min-h-[3.5rem]" aria-live="polite">
        {won > 0 && <div className="text-2xl font-black text-rush-brand">+{fmtCoins(won)} coins</div>}
        <div className="text-sm text-slate-300">{msg}</div>
      </div>
      <FunBet bet={bet} onBet={setBet} busy={busy || state !== 'ready'} onPlay={play} />
      <details className="mt-4 text-sm text-slate-300"><summary className="cursor-pointer text-center">Paytable (× bet, per row)</summary>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-3">{GEMS.map((g) => <div key={g} className="flex items-center gap-2 bg-black/40 rounded-lg p-2"><img src={src(g)} alt={g.toLowerCase()} className="w-10 h-10 object-contain" />{g === 'WILD' ? <span>Stands for any gem</span> : <span className="tabular-nums">{[6, 5, 4, 3].map((n) => <React.Fragment key={n}>{n}: {gemPay(g, n)}<br /></React.Fragment>)}</span>}</div>)}</div>
      </details>
    </div>
  );
};
export default GemCascade;
