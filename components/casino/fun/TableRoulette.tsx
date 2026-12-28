import React, { useCallback, useMemo, useRef, useState } from 'react';
import { RouletteTable, RouletteWheel } from 'react-casino-roulette'; // github.com/IvanAdmaers/react-casino-roulette (MIT)
import 'react-casino-roulette/dist/index.css';
import { fmtCoins, getCoins, setCoins } from './coins';
import { rouletteReturn, spinPocket } from './funMath';

const CHIPS = [100, 500, 1000, 5000];
const COLORS: Record<number, string> = { 100: '#2563eb', 500: '#dc2626', 1000: '#16a34a', 5000: '#111827' };
const icon = (amount: number) => {
  const c = COLORS[[...CHIPS].reverse().find((x) => amount >= x) ?? 100]; const v = amount / 100;
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="19" fill="${c}"/><circle cx="20" cy="20" r="16" fill="none" stroke="#fff" stroke-width="4" stroke-dasharray="7 5.5"/><circle cx="20" cy="20" r="12.5" fill="${c}"/><text x="20" y="25" text-anchor="middle" font-family="Arial" font-weight="700" font-size="${v > 999 ? 9 : 13}" fill="#fff">${v}</text></svg>`)}`;
};
type Placed = Record<string, { amount: number; numbers: string[] }>;

const TableRoulette: React.FC = () => {
  const [chip, setChip] = useState(100);
  const [placed, setPlaced] = useState<Placed>({});
  const [start, setStart] = useState(false);
  const [pocket, setPocket] = useState('-1');
  const [msg, setMsg] = useState('Tap the table to place chips, then spin.');
  const [won, setWon] = useState(0);
  const round = useRef(0);
  const total = useMemo(() => Object.values(placed).reduce((a, b) => a + b.amount, 0), [placed]);
  const icons = useMemo(() => Object.fromEntries(Object.entries(placed).map(([k, v]) => [k, { icon: icon(v.amount) }])), [placed]);
  const onBet = useCallback(({ id, payload }: { id: string; payload: string[] }) => {
    if (start) return;
    setPlaced((p) => {
      if (Object.values(p).reduce((a, b) => a + b.amount, 0) + chip > getCoins()) { setMsg('Not enough free coins for that chip.'); return p; }
      return { ...p, [id]: { amount: (p[id]?.amount || 0) + chip, numbers: payload } };
    });
  }, [chip, start]);
  const spin = () => {
    if (start || !total || getCoins() < total) return;
    const n = spinPocket();
    round.current = Object.values(placed).reduce((a, b) => a + b.amount * rouletteReturn(b.numbers, n), 0);
    setCoins(getCoins() - total + round.current); // settled at once, so leaving mid-spin never loses a win
    setWon(0); setMsg('No more bets…'); setPocket(n); setStart(true);
  };
  const end = () => { setStart(false); setWon(round.current); setMsg(`Number ${pocket}. ${round.current ? '' : 'No win this time.'}`); };
  return (
    <div className="max-w-4xl mx-auto">
      <div className="fun-wheel"><RouletteWheel start={start} winningBet={pocket} onSpinningEnd={end} /></div>
      <div className="text-center my-3 min-h-[3.5rem]" aria-live="polite">
        {won > 0 && <div className="text-2xl font-black text-rush-brand">+{fmtCoins(won)} coins</div>}
        <div className="text-sm text-slate-200">{msg}</div>
      </div>
      <div className="flex flex-wrap justify-center items-center gap-2 mb-4">
        {CHIPS.map((c) => <button key={c} disabled={start} onClick={() => setChip(c)} aria-label={`Chip ${c / 100}`} aria-pressed={chip === c} className={`w-12 h-12 rounded-full ${chip === c ? 'ring-4 ring-rush-brand' : ''}`}><img src={icon(c)} alt="" /></button>)}
        <button disabled={start || !total} onClick={() => setPlaced({})} className="h-11 px-4 rounded-lg bg-black/50 border border-white/20 disabled:opacity-40">Clear</button>
        <button disabled={start || !total} onClick={spin} className="h-12 px-8 rounded-xl font-black text-black bg-rush-accent disabled:opacity-40">SPIN{total ? ` (${fmtCoins(total)})` : ''}</button>
      </div>
      <div className="overflow-x-auto pb-2"><div className="fun-table min-w-[640px]" style={{ pointerEvents: start ? 'none' : undefined }}><RouletteTable bets={icons} onBet={onBet} /></div></div>
    </div>
  );
};
export default TableRoulette;
