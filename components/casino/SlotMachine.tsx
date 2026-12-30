import { artUrl } from './artUrl';
import React, { useEffect, useState } from 'react';
import { casinoSlotsSpin, casinoSlotsGames, type SlotGameInfo, type SlotRound, type VideoSlotInfo } from '../../services/api';
import Slot2D from './slot2d/Slot2D';

// Super Slots: three reels, one line (the middle row), played on its own endpoint and drawn by the screen all slots share.
interface Props { onSetBalance: (balance: number) => void; userBalance: number; onClose: () => void }
const ART = '/slots/super/';
const EMOJI: Record<string, string> = { '🍒': 'CHERRY', '🍋': 'LEMON', '🍇': 'GRAPE', '🔔': 'BELL', '💎': 'DIAMOND', '7️⃣': 'SEVEN' };
const KEYS = Object.values(EMOJI);
const PICTURES = { url: (k: string) => artUrl(`${ART}sym-${k.toLowerCase()}.webp`), logo: artUrl(`${ART}logo.webp`), bg: artUrl(`${ART}bg.webp`) };
const STAKES = [10, 20, 50, 100, 200, 500, 1000];
const pick = (not: string) => { const l = KEYS.filter((k) => k !== not); return l[Math.floor(Math.random() * l.length)]; };

const toGame = (info: SlotGameInfo): VideoSlotInfo => ({
  id: 'super-slots', name: 'Super Slots', tagline: '', volatility: 'High', color: ['#4b1286', '#0c0418'], symbols: Object.fromEntries(Object.entries(EMOJI).map(([e, k]) => [k, e])),
  rtp: info.rtp, lines: 1, reels: 3, rows: 3, paylines: [[1, 1, 1]], paytable: Object.fromEntries(Object.entries(info.paytable).filter(([e]) => EMOJI[e]).map(([e, v]) => [EMOJI[e], { 3: v }])),
  scatterPay: {}, freeSpins: {}, freeSpinMultiplier: 1, wildExpand: false, scatterName: '', wildName: '',
});

const SlotMachine: React.FC<Props> = ({ onSetBalance, userBalance }) => {
  const [game, setGame] = useState<VideoSlotInfo | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    casinoSlotsGames().then((r) => { const i = r.games.find((g) => g.id === 'fruit'); if (!i) throw new Error('This game is not available.'); setNote(`Two cherries on the first two reels pay ×${i.twoCherries}.`); setGame(toGame(i)); })
      .catch((e) => setError(e?.message || 'Error'));
  }, []);
  if (!game) return <div className="p-8 text-center text-sm text-slate-300">{error || 'Loading…'}</div>;

  const play = async (stake: number): Promise<SlotRound> => {
    const r = await casinoSlotsSpin(stake);
    const line = r.reels.map((e) => EMOJI[e]);
    const count = r.payout > 0 ? (line[0] === line[1] && line[1] === line[2] ? 3 : 2) : 0;
    const wins = count ? [{ line: 0, symbol: line[0], count, pay: r.multiplier }] : [];
    // only the middle row is the result; the rows above and below are decoration and never show the symbol of the line
    return { spins: [{ grid: line.map((s) => [pick(s), s, pick(s)]), wins, scatters: 0, free: false, win: r.payout }], payout: r.payout, freeSpins: 0, demo: false, balance: r.balance };
  };
  return <Slot2D game={game} stakes={{ ALL: STAKES, EUR: STAKES }} balance={userBalance} balanceEur={0} accountCurrency="ALL" onBalances={(lek) => onSetBalance(lek)} play={play} pictures={PICTURES} note={note} />;
};
export default SlotMachine;
