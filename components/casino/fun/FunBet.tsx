import React from 'react';
import { fmtCoins, useCoins } from './coins';

const STEPS = [100, 500, 1000, 5000, 10000]; // hundredths of a coin
/** Bet picker + main button shared by the free-coin slots. */
const FunBet: React.FC<{ bet: number; onBet: (v: number) => void; busy: boolean; label?: string; onPlay: () => void }> = ({ bet, onBet, busy, label = 'SPIN', onPlay }) => {
  const coins = useCoins();
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 mt-4">
      <div className="flex gap-1.5" role="group" aria-label="Bet">
        {STEPS.map((s) => (
          <button key={s} disabled={busy} onClick={() => onBet(s)} aria-pressed={bet === s}
            className={`min-w-[44px] h-11 px-2 rounded-lg font-bold text-sm border disabled:opacity-50 ${bet === s ? 'bg-rush-brand text-black border-rush-brand' : 'bg-black/50 text-white border-white/20'}`}>{s / 100}</button>
        ))}
      </div>
      <button onClick={onPlay} disabled={busy || coins < bet} className="h-12 px-10 rounded-xl font-black text-lg text-black bg-rush-accent disabled:opacity-40">{label}</button>
      {coins < bet && !busy && <div className="w-full text-center text-sm text-slate-300">Not enough free coins ({fmtCoins(coins)}). Pick a smaller bet or refill.</div>}
    </div>
  );
};
export default FunBet;
