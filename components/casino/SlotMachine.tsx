import { formatMultiplier } from '../../utils/formatMultiplier';
import React, { useState, useEffect } from 'react';
import { casinoSlotsSpin, casinoSlotsGames, SlotGameInfo } from '../../services/api';
import SlotReel from './SlotReel';
import { registerSlotArt, clearSlotArt } from './slotArt';
import CountUp from './CountUp';
import CoinBurst from './CoinBurst';

interface SlotMachineProps {
  onSetBalance: (balance: number) => void;
  userBalance: number;
  onClose: () => void;
}

const SYMBOLS = ['🍒', '🍋', '🍇', '💎', '🔔', '7️⃣'];
const ART = '/slots/super/';
// Painted pictures for the six symbols (public/slots/super); a symbol without a file keeps its icon.
const SYMBOL_ART: Record<string, string> = { '🍒': `${ART}sym-cherry.webp`, '🍋': `${ART}sym-lemon.webp`, '🍇': `${ART}sym-grape.webp`, '💎': `${ART}sym-diamond.webp`, '🔔': `${ART}sym-bell.webp`, '7️⃣': `${ART}sym-seven.webp` };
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
  // Registered before the first paint: the symbol icons are memoised, so art registered later (in an effect) would not replace the emoji pictures already drawn.
  useState(() => registerSlotArt(SYMBOL_ART));
  useEffect(() => { registerSlotArt(SYMBOL_ART); return () => clearSlotArt(); }, []);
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

  const won = winAmount > 0 && !isSpinning;
  const STAKE_CHIPS = [10, 20, 50, 100, 500];
  return (
    <div className="flex flex-col items-center justify-center min-h-[500px] rounded-2xl p-6 sm:p-8 border border-yellow-500/40 shadow-[0_0_60px_rgba(168,85,247,0.25)] relative overflow-hidden"
      style={{ background: `linear-gradient(rgba(11,6,20,0.45), rgba(11,6,20,0.8)), url(${ART}bg.webp) center / cover, #0b0614` }}>
      {burst > 0 && <CoinBurst key={burst} />}
      {/* soft spotlight behind the machine */}
      <div className="pointer-events-none absolute left-1/2 top-24 -translate-x-1/2 w-[28rem] h-[28rem] rounded-full bg-yellow-400/10 blur-3xl" />
      <button onClick={onClose} className="absolute top-4 left-4 z-10 text-white/80 hover:text-yellow-300 font-bold text-sm">‹ Back to Lobby</button>

      <h2 className="relative mt-4 mb-1"><img src={`${ART}logo.webp`} alt="Super Slots" draggable={false} className="h-28 sm:h-32 w-auto object-contain drop-shadow-[0_4px_16px_rgba(250,204,21,0.35)]" /></h2>
      <div className="relative text-[11px] uppercase tracking-[0.35em] text-yellow-200/70 mb-6">Win up to 300x your stake</div>

      <div className="bulbs w-full max-w-xs" />
      <div className="relative mb-6">
        {/* pay line markers on the middle row */}
        <span className="absolute -left-5 top-1/2 -translate-y-1/2 text-yellow-400 text-lg drop-shadow">▶</span>
        <span className="absolute -right-5 top-1/2 -translate-y-1/2 text-yellow-400 text-lg drop-shadow">◀</span>
        <div className={`flex gap-3 bg-gradient-to-b from-[#0d0d12] to-black p-4 rounded-2xl border-4 transition-all duration-300 ${won ? 'border-green-400 shadow-[0_0_40px_rgba(74,222,128,0.55)]' : 'border-yellow-600 shadow-[inset_0_0_30px_rgba(0,0,0,0.8),0_0_30px_rgba(212,175,55,0.3)]'}`}>
          {reels.map((rows, idx) => (
            <SlotReel key={idx} symbols={rows} spinning={reelSpin[idx]} pool={SYMBOLS} className="w-24" rowCount={3} litRows={won ? [1] : []} />
          ))}
        </div>
      </div>

      <div className={`mb-5 h-9 text-center text-2xl font-black tracking-wide transition-colors ${won ? 'text-green-300 drop-shadow-[0_0_12px_rgba(74,222,128,0.7)]' : isSpinning ? 'text-yellow-200 animate-pulse' : 'text-white/90'}`}>{message}</div>

      <div className="bg-black/50 backdrop-blur p-5 rounded-2xl w-full max-w-md border border-yellow-500/25">
        <div className="flex justify-between items-center mb-4 text-white">
            <div>
                <span className="text-[11px] text-gray-400 uppercase tracking-widest block">Balance</span>
                <span className="font-bold text-yellow-400 text-lg tabular-nums">{userBalance.toFixed(2)} L</span>
            </div>
            <div>
                <span className="text-[11px] text-gray-400 uppercase tracking-widest block text-right">Win</span>
                <span className="font-black text-green-400 text-2xl tabular-nums">{winAmount > 0 ? <CountUp value={winAmount} format={(n) => `+${Math.round(n)}`} /> : '0'}</span>
            </div>
        </div>

        <div className="flex flex-wrap gap-1.5 mb-4" aria-label="Quick stake">
          {STAKE_CHIPS.map((v) => (
            <button key={v} onClick={() => setStake(v)} disabled={isSpinning}
              className={`flex-1 min-w-[3rem] rounded-full py-1.5 text-sm font-bold border transition-colors ${stake === v ? 'bg-yellow-400 text-black border-yellow-300' : 'bg-white/5 text-gray-200 border-white/10 hover:bg-white/10'}`}>{v}</button>
          ))}
        </div>

        <div className="flex items-center justify-between gap-4">
            <div className="flex flex-col">
                <label className="text-[11px] text-gray-400 mb-1 uppercase tracking-widest">Stake</label>
                <div className="flex items-center gap-2">
                    <button onClick={() => setStake(Math.max(1, stake - 5))} className="bg-white/10 hover:bg-white/20 w-9 h-9 rounded-lg text-white text-lg">-</button>
                    <input type="number" readOnly value={stake} className="w-16 bg-black text-white text-center rounded-lg border border-white/15 py-1.5 font-bold" />
                    <button onClick={() => setStake(stake + 5)} className="bg-white/10 hover:bg-white/20 w-9 h-9 rounded-lg text-white text-lg">+</button>
                </div>
            </div>
            <button
                onClick={spin}
                disabled={isSpinning}
                aria-label="Spin"
                className={`relative shrink-0 w-24 h-24 transform transition-transform ${isSpinning ? 'opacity-70 scale-95 cursor-not-allowed' : 'hover:scale-105 active:scale-90 drop-shadow-[0_0_18px_rgba(250,204,21,0.55)]'}`}
            >
                <img src={`${ART}${isSpinning ? 'spin-button-pressed' : 'spin-button'}.webp`} alt="" draggable={false} className={`w-full h-full object-contain ${isSpinning ? 'animate-spin' : ''}`} />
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
