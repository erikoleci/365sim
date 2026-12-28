import React, { useState } from 'react';
import './fun.css';
import './rush/rush.css';
import GameShell from '../GameShell';
import GameBoundary from '../GameBoundary';
import { FUN_GAMES } from './catalog';
import { fmtCoins, refillCoins, useCoins } from './coins';

/** The "Free games" row at the end of the casino lobby. Free coins only: the lek / euro balance is never read or changed here. */
const FunZone: React.FC = () => {
  const coins = useCoins();
  const [id, setId] = useState<string | null>(null);
  const game = FUN_GAMES.find((g) => g.id === id);
  const close = () => setId(null);
  return (
    <section aria-label="Free games" className="mt-10">
      <h3 className="lb-sec"><span className="lb-serif lb-foil text-2xl font-black">Free Games</span><span className="text-xs text-slate-400">{FUN_GAMES.length} games</span></h3>
      <div className="flex flex-wrap items-center gap-3 mb-4 text-sm text-slate-300">
        <span>Free coins: <b className="text-white tabular-nums">{fmtCoins(coins)}</b></span>
        <button onClick={refillCoins} className="h-9 px-3 rounded-lg border border-white/25 text-white hover:bg-white/10">Refill</button>
        <span className="text-slate-400">For fun only. Your balance is not used and nothing can be paid out.</span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {FUN_GAMES.map((g) => (
          <button key={g.id} className="fun-tile" onClick={() => setId(g.id)} aria-label={`${g.name}, free game`}>
            <span className="fun-pic" style={{ background: `radial-gradient(circle at 50% 40%, ${g.color}, #0b141b)` }} aria-hidden>{g.img ? <img src={g.img} alt="" loading="lazy" /> : g.icon}</span>
            <span className="p-3"><b className="block text-white">{g.name}</b><span className="text-xs text-slate-300">{g.tagline}</span></span>
          </button>
        ))}
      </div>
      {game && (
        <GameShell title={game.name} onBack={close} balance={`${fmtCoins(coins)} free coins`} accent="#ffb800"
          extra={coins < 100 ? <button onClick={refillCoins} className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[1010] h-12 px-6 rounded-xl font-black text-black bg-rush-brand">Refill free coins</button> : undefined}>
          <GameBoundary key={game.id} onBack={close}>
            <React.Suspense fallback={<p className="text-center text-slate-300 py-16">Loading…</p>}><game.el lobbyId="fun" balanceCents={coins} /></React.Suspense>
          </GameBoundary>
        </GameShell>
      )}
    </section>
  );
};
export default FunZone;
