import { formatMultiplier } from '../../utils/formatMultiplier';
import React, { useState, useEffect } from 'react';
import { casinoSlotsSpin, casinoSlotsGames, SlotGameInfo } from '../../services/api';
import SlotReel from './SlotReel';
import CountUp from './CountUp';
import CoinBurst from './CoinBurst';

interface SlotMachineProps {
  onSetBalance: (balance: number) => void;
  userBalance: number;
  onClose: () => void;
}

const SYMBOLS = ['🍒', '🍋', '🍇', '💎', '🔔', '7️⃣'];
const SlotMachine: React.FC<SlotMachineProps> = ({ onSetBalance, userBalance, onClose }) => {
  // three reels, three visible rows each: the middle row is the pay line the server's result is on
  const [reels, setReels] = useState<string[][]>([['🍒', '7️⃣', '🍋'], ['🍇', '7️⃣', '🔔'], ['🍋', '7️⃣', '💎']]);
  const pick = () => SYMBOLS[Math.floor(Math.random() * SYMBOLS.length)];
  const [isSpinning, setIsSpinning] = useState(false);
  const [reelSpin, setReelSpin] = useState([false, false, false]); // each reel stops on its own, left to right
  const [burst, setBurst] = useState(0);
  const [stake, setStake] = useState(10);
  const [message, setMessage] = useState('GOOD LUCK!');
  const [winAmount, setWinAmount] = useState(0);
  // The paytable and the RTP come from the server (the real numbers the game runs on).
  const [info, setInfo] = useState<SlotGameInfo | null>(null);
  useEffect(() => { casinoSlotsGames().then((r) => setInfo(r.games.find((g) => g.id === 'fruit') || null)).catch(() => {}); }, []);

  const spin = async () => {
    if (userBalance < stake) {
      setMessage('INSUFFICIENT FUNDS');
      return;
    }
    if (isSpinning) return;

    setIsSpinning(true);
    setWinAmount(0);
    setMessage('SPINNING...');

    try {
      // Ask the server for the real, authoritative result up front, then
      // just animate towards it — the server has already deducted the
      // stake and credited any winnings by the time this resolves.
      const resultPromise = casinoSlotsSpin(stake);

      setReelSpin([true, true, true]);
      const { reels: finalReels, payout, balance, multiplier } = await resultPromise;
      await new Promise((r) => setTimeout(r, 900));
      // The reels stop one after the other (like the real thing), the last one a little later.
      for (let i = 0; i < 3; i += 1) {
        setReels((prev) => prev.map((rows, k) => (k === i ? [pick(), finalReels[i], pick()] : rows)));
        setReelSpin((prev) => prev.map((v, k) => (k === i ? false : v)));
        await new Promise((r) => setTimeout(r, 420));
      }
      onSetBalance(balance);
      setIsSpinning(false);

      if (payout > 0) {
        setWinAmount(payout);
        if (multiplier >= 3) setBurst((n) => n + 1);
        setMessage(`WIN! ${payout} L (x${multiplier})`);
      } else {
        setMessage('NO WIN');
      }
    } catch (err: any) {
      setReelSpin([false, false, false]);
      setIsSpinning(false);
      setMessage(err?.message || 'Something went wrong');
    }
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-[500px] bg-gradient-to-b from-purple-900 to-black rounded-lg p-8 border-4 border-yellow-600 shadow-2xl relative overflow-hidden">
      {burst > 0 && <CoinBurst key={burst} />}
      <button onClick={onClose} className="absolute top-4 left-4 text-white hover:text-yellow-400 font-bold">‹ Back to Lobby</button>
      
      <h2 className="text-4xl font-bold text-yellow-400 mb-8 tracking-widest drop-shadow-md">SUPER SLOTS</h2>

      <div className="bulbs w-full max-w-xs" />
      <div className="flex gap-3 mb-8 bg-black/80 p-4 rounded-xl border-4 border-yellow-600 shadow-[inset_0_0_30px_rgba(0,0,0,0.8),0_0_30px_rgba(212,175,55,0.3)]">
        {reels.map((rows, idx) => (
          <SlotReel key={idx} symbols={rows} spinning={reelSpin[idx]} pool={SYMBOLS} className="w-24" rowCount={3} litRows={winAmount > 0 && !isSpinning ? [1] : []} />
        ))}
      </div>

      <div className="text-2xl font-bold text-white mb-6 h-8 text-center animate-pulse">{message}</div>

      <div className="bg-gray-800 p-6 rounded-xl w-full max-w-md border border-gray-600">
        <div className="flex justify-between items-center mb-4 text-white">
            <div>
                <span className="text-xs text-gray-400 uppercase block">Balance</span>
                <span className="font-bold text-yellow-400">{userBalance.toFixed(2)} L</span>
            </div>
            <div>
                <span className="text-xs text-gray-400 uppercase block text-right">Win</span>
                <span className="font-bold text-green-400 text-xl">{winAmount > 0 ? <CountUp value={winAmount} format={(n) => `+${Math.round(n)}`} /> : '0'}</span>
            </div>
        </div>

        <div className="flex items-center justify-between gap-4">
            <div className="flex flex-col">
                <label className="text-xs text-gray-400 mb-1">STAKE</label>
                <div className="flex items-center gap-2">
                    <button onClick={() => setStake(Math.max(1, stake - 5))} className="bg-gray-700 w-8 h-8 rounded text-white">-</button>
                    <input type="number" readOnly value={stake} className="w-16 bg-black text-white text-center rounded border border-gray-600 py-1" />
                    <button onClick={() => setStake(stake + 5)} className="bg-gray-700 w-8 h-8 rounded text-white">+</button>
                </div>
            </div>
            <button 
                onClick={spin} 
                disabled={isSpinning}
                className={`flex-1 py-4 rounded-lg font-bold text-xl shadow-lg transform transition-transform active:scale-95 ${isSpinning ? 'bg-gray-600 cursor-not-allowed' : 'bg-gradient-to-r from-yellow-500 to-yellow-600 text-black hover:from-yellow-400 hover:to-yellow-500'}`}
            >
                {isSpinning ? '...' : 'SPIN'}
            </button>
        </div>
      </div>
      
      {info && (
        <div className="mt-8 w-full max-w-md">
          <div className="text-center text-[11px] uppercase tracking-widest text-yellow-500/80 mb-2">Paytable</div>
          <div className="grid grid-cols-3 gap-2">
            {Object.entries(info.paytable).map(([sym, mul]) => (
              <div key={sym} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-sm">
                <span>{sym}{sym}{sym}</span>
                <span className="font-bold text-yellow-400 tabular-nums">{formatMultiplier(mul)}</span>
              </div>
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-gray-300">
            <span>🍒🍒 <span className="text-xs text-gray-400">(reels 1-2)</span></span>
            <span className="font-bold text-yellow-400 tabular-nums">{formatMultiplier(info.twoCherries)}</span>
          </div>
        </div>
      )}
    </div>
  );
};

export default SlotMachine;
