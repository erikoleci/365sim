import { artUrl } from './artUrl';
import React, { useEffect, useRef, useState } from 'react';
import { winTier } from './BigWin';
import { casinoHoldWinInfo, casinoHoldWinPlay, type HoldWinRound } from '../../services/api';
import { sfx } from './slotSound';
import { loadPicture } from './slot2d/pictures';
import SlotFrame, { BIG, sleep, useBanner } from './slot2d/SlotFrame';
import './casino.css';

interface Props { onSetBalance: (balance: number) => void; userBalance: number; onClose: () => void }
const STAKES = [10, 20, 50, 100, 200, 500, 1000];
const COIN = '/casino/art/coin.webp';
const short = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : n % 1 ? n.toFixed(2) : String(n));
const EMPTY = () => Array(15).fill(0) as number[];

// HOLD & WIN: land 6+ coins to lock them in; every new coin resets 3 respins. Fill all 15 cells for the board bonus.
const HoldWin: React.FC<Props> = ({ onSetBalance, userBalance }) => {
  const [info, setInfo] = useState<{ cols: number; rows: number; minTrigger: number; lives: number; fullBoardBonus: number } | null>(null);
  const [stake, setStake] = useState(100);
  const [board, setBoard] = useState<number[]>(() => { const b = EMPTY(); [1, 2, 0.5, 5, 10].forEach((v, i) => { b[i * 3 + 1] = v; }); return b; });
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  const [lives, setLives] = useState(0);
  const [bonus, setBonus] = useState(false);
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const [note, setNote] = useState('');
  const [win, setWin] = useState(0);
  const [burst, setBurst] = useState({ id: 0, power: 0 });
  const [loaded, setLoaded] = useState(0);
  const { banner, announce, skip } = useBanner();
  const alive = useRef(true);
  const locked = useRef(100);
  const pace = useRef(1);
  const wait = (ms: number) => sleep(ms * pace.current);
  useEffect(() => {
    alive.current = true;
    const coin = loadPicture(COIN, () => alive.current).then(() => {}, () => {});
    Promise.all([casinoHoldWinInfo(), coin]).then(([i]) => { if (alive.current) { setInfo(i); setLoaded(1); } }).catch((e) => setMsg(e?.message || 'Error'));
    return () => { alive.current = false; };
  }, []);
  const min = info?.minTrigger ?? 6; const maxLives = info?.lives ?? 3; const full = info?.fullBoardBonus ?? 50;

  const spin = async (quick: boolean): Promise<boolean> => {
    if (busy) return false;
    pace.current = quick ? 0.35 : 1; locked.current = stake;
    setBusy(true); setMsg(''); setWin(0); setBoard(EMPTY()); setFresh(new Set()); setLives(0); setNote(''); setHeld(Math.round((userBalance - stake) * 100) / 100); sfx.spin();
    let r: HoldWinRound;
    try { r = await casinoHoldWinPlay(stake); } catch (e: any) { if (alive.current) { setMsg(e?.message || 'Connection problem. Please try again.'); setHeld(null); setBusy(false); } return false; }
    const b = EMPTY(); const sum = () => Math.round(b.reduce((a, v) => a + v, 0) * stake * 100) / 100;
    for (const c of r.start) { b[c.cell] = c.value; if (!alive.current) break; setBoard([...b]); setFresh(new Set([c.cell])); sfx.click(); await wait(230); }
    if (!alive.current) { onSetBalance(r.balance); return false; }
    if (!r.bonus) { setNote(`${r.start.length} of ${min} coins`); setFresh(new Set()); await wait(350); onSetBalance(r.balance); if (alive.current) { setHeld(null); setBusy(false); } return true; }
    sfx.win(true); setBonus(true); setLives(maxLives); setWin(sum());
    await announce({ title: 'Hold & Win', value: r.start.length, money: false, note: 'coins are locked. Every new coin gives the respins back' }, 2400);
    for (const rs of r.respins) {
      if (!alive.current) break;
      await wait(620);
      for (const c of rs.landed) b[c.cell] = c.value;
      setBoard([...b]); setFresh(new Set(rs.landed.map((c) => c.cell))); setLives(rs.lives); setWin(sum());
      if (rs.landed.length) sfx.win(false); else sfx.stop();
    }
    onSetBalance(r.balance);
    if (!alive.current) return false;
    setFresh(new Set()); setWin(r.payout); setHeld(null); await wait(400);
    const tier = winTier(r.payout, stake); setBurst((x) => ({ id: x.id + 1, power: 1.5 + tier }));
    await announce({ title: r.full ? 'Full board' : BIG[tier] || 'You won', value: r.payout, money: true, note: r.full ? `+${full}× board bonus` : '' }, 3000);
    if (alive.current) { setBonus(false); setLives(0); setBusy(false); }
    return false;
  };

  const paytable = (
    <>
      <h3>How to play</h3>
      <div className="s2-rule"><img src={COIN} alt="Coin" /><p>Every coin shows its own prize. Land {min} or more coins to start the bonus; with fewer coins the spin pays nothing.</p></div>
      <p>In the bonus the coins stay locked and you get {maxLives} respins. Every new coin locks too and gives all {maxLives} respins back. When the respins are over, the prizes of all coins are added up.</p>
      <p>Fill all 15 places for a bonus of {full}× the bet. Maximum win per round: 2000× the bet.</p>
    </>
  );
  return (
    <SlotFrame id="hold-win" name="Hold & Win" logo={artUrl('/slots/hold-win/logo.webp')} bg={artUrl('/slots/hold-win/bg.webp')} wideBg button="#d3202b" base="#12041f" night={bonus}
      counter={bonus ? `Respins ${lives} / ${maxLives}` : note || undefined} loaded={loaded} icons={[COIN, COIN, COIN]} facts={['5 × 3', `${min}+ coins start the bonus`, `${maxLives} respins`, `Full board +${full}×`]}
      currency="ALL" wallet={userBalance} shown={held ?? userBalance} stake={stake} onStake={setStake} stakes={STAKES} maxStake={100000000}
      win={win} msg={msg} onMsg={setMsg} busy={busy} spin={spin} hurry={() => { pace.current = 0.35; }} banner={banner} skipBanner={skip} burst={burst} paytable={paytable}>
      <div className="s2-board s2-coins" style={{ gridTemplateColumns: `repeat(${info?.cols ?? 5}, minmax(0, 1fr))`, gridTemplateRows: 'repeat(3, minmax(0, 1fr))' }}>
        {board.map((v, i) => <div key={i} className={`s2-cell${v && bonus ? ' s2-hit' : ''}`}>{v > 0 && <div className={`s2-coin${fresh.has(i) ? ' tumble-drop' : ''}`}><b>{short(Math.round(v * (busy ? locked.current : stake) * 100) / 100)}</b><small>{short(v)}×</small></div>}</div>)}
      </div>
    </SlotFrame>
  );
};
export default HoldWin;
