import { artUrl } from './artUrl';
import React, { useEffect, useRef, useState } from 'react';
import * as api from '../../services/api';
import { winTier } from './BigWin';
import { sfx } from './slotSound';
import { loadPicture } from './slot2d/pictures';
import SlotFrame, { BIG, money, sleep, useBanner, type Cur } from './slot2d/SlotFrame';
import './casino.css';

const NAMES = ['GUMMY', 'LOLLI', 'DONUT', 'CUPCAKE', 'ICECREAM', 'CAKE', 'CHOCO', 'SCATTER'];
const pic = (k: string) => artUrl(`/slots/sym/candy-blast/${k}.webp`); // the candy pictures of Candy Blast (same symbols)

interface Props { balance?: number; balanceEur?: number; accountCurrency?: 'ALL' | 'EUR' | 'BOTH'; onBalances?: (lek: number, eur: number) => void; onClose: () => void }

// Sugar Cascade: 6x5 grid, 8+ equal symbols pay anywhere, winners pop, the rest fall, new ones drop in.
// The server draws the whole round (every step); this component only plays it back.
const TumbleSlot: React.FC<Props> = ({ balance = 0, balanceEur = 0, accountCurrency = 'BOTH', onBalances }) => {
  const [info, setInfo] = useState<Awaited<ReturnType<typeof api.casinoTumbleInfo>> | null>(null);
  const startCur: Cur = accountCurrency === 'EUR' ? 'EUR' : 'ALL';
  const [currency, setCurrency] = useState<Cur>(startCur);
  const [stake, setStake] = useState(0);
  const [grid, setGrid] = useState<string[][]>([]);
  const [gen, setGen] = useState(0); // bumps on every refill so the symbols drop in
  const [pop, setPop] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState<number | null>(null);
  const [win, setWin] = useState(0);
  const [mult, setMult] = useState(1);
  const [free, setFree] = useState<{ n: number; of: number } | null>(null);
  const [msg, setMsg] = useState('');
  const [burst, setBurst] = useState({ id: 0, power: 0 });
  const [loaded, setLoaded] = useState(0);
  const { banner, announce, skip } = useBanner();
  const alive = useRef(true);
  const pace = useRef(1); // 1 = normal; turbo and a tap on STOP make it shorter
  const wait = (ms: number) => sleep(ms * pace.current);
  useEffect(() => {
    alive.current = true; let n = 0;
    const pics = NAMES.map((k) => loadPicture(pic(k), () => alive.current).catch(() => null).then(() => { n += 1; if (alive.current) setLoaded(n / (NAMES.length + 1)); }));
    Promise.all([api.casinoTumbleInfo(), ...pics]).then(([i]) => {
      if (!alive.current) return;
      setInfo(i); setStake(i.stakes[startCur][3]); setLoaded(1);
      setGrid(Array.from({ length: i.cols }, (_, c) => Array.from({ length: i.rows }, (_x, r) => NAMES[(c * 2 + r * 3) % 7])));
    }).catch((e) => setMsg(e?.message || 'Error'));
    return () => { alive.current = false; };
  }, [startCur]);

  const wallet = currency === 'EUR' ? balanceEur : balance;
  const spin = async (quick: boolean): Promise<boolean> => {
    if (busy) return false;
    pace.current = quick ? 0.35 : 1;
    setBusy(true); setMsg(''); setWin(0); setMult(1); setPop(new Set()); setHeld(Math.round((wallet - stake) * 100) / 100); sfx.spin();
    let res: api.TumbleRound;
    try { res = await api.casinoTumbleSpin(stake, currency); } catch (e: any) { if (alive.current) { setMsg(e?.message || 'Connection problem. Please try again.'); setHeld(null); setBusy(false); } return false; }
    const settle = () => { if (res.balance !== undefined) onBalances?.(res.balance, res.balanceEur ?? balanceEur); };
    let sum = 0; const total = res.spins.length - 1;
    const add = (v: number) => { sum += v; setWin(Math.round(sum * 100) / 100); };
    for (let i = 0; i < res.spins.length; i += 1) {
      const sp = res.spins[i];
      if (i === 1) { sfx.win(true); await announce({ title: 'Free spins', value: total, money: false, note: 'Every winning tumble raises the multiplier' }, 2600); }
      if (!alive.current) { settle(); return false; }
      if (sp.free) setFree({ n: i, of: total });
      setMult(1); if (i > 0) sfx.spin();
      setGrid(sp.first); setGen((g) => g + 1); await wait(650);
      if (sp.scatterWin > 0) { add(sp.scatterWin); sfx.win(true); await wait(500); }
      for (const st of sp.steps) {
        if (!alive.current) { settle(); return false; }
        setPop(new Set(st.wins.flatMap((w) => w.cells.map(([c, r]) => `${c}-${r}`)))); sfx.win(st.win >= stake * 2); await wait(700);
        add(st.win); if (sp.free) setMult(st.multiplier + 1);
        if (st.win >= stake * 2) setBurst((b) => ({ id: b.id + 1, power: Math.min(2, st.win / stake / 6 + 0.4) }));
        setPop(new Set()); setGrid(st.grid); setGen((g) => g + 1); sfx.stop(); await wait(540);
      }
      if (sp.free) await wait(250);
    }
    if (!alive.current) { settle(); return false; }
    setWin(res.payout); settle(); setHeld(null);
    const tier = winTier(res.payout, stake);
    if (total > 0) { setBurst((b) => ({ id: b.id + 1, power: 2 })); await announce({ title: 'Free spins', value: res.payout, money: true, note: 'Total win' }, 3000); } else if (tier > 0) { setBurst((b) => ({ id: b.id + 1, power: 1 + tier })); await announce({ title: BIG[tier], value: res.payout, money: true }, 3400); }
    if (!alive.current) return false;
    setFree(null); setMult(1); setBusy(false);
    return tier === 0 && total === 0;
  };

  const cash = (x: number) => money(Math.round(x * stake * 100) / 100, currency);
  const paytable = info && (
    <>
      <h3>Paytable</h3><p>Prizes for equal symbols anywhere on the grid, at a bet of {money(stake, currency)}</p>
      <div className="s2-grid">{Object.entries(info.paytable).reverse().map(([k, v]) => <div key={k}><img src={pic(k)} alt="" /><dl>{['12+', '10-11', '8-9'].map((t, i) => <React.Fragment key={t}><dt>{t}</dt><dd>{cash(v[2 - i])}</dd></React.Fragment>)}</dl></div>)}</div>
      <div className="s2-rule"><img src={pic('SCATTER')} alt="Scatter" /><p>Four or more gifts start {info.freeSpins} free spins ({[4, 5, 6].filter((n) => info.scatterPay[n]).map((n) => `${n}${n === 6 ? '+' : ''} pay ${cash(info.scatterPay[n])}`).join(' · ')}). In the free spins every winning tumble raises the multiplier by one until the round ends.</p></div>
      <p>Winning symbols disappear, the others fall and new ones drop in, for as long as there are wins. Maximum win per round: {info.maxWin}× the bet.</p>
    </>
  );
  return (
    <SlotFrame id="sugar-cascade" name="Sugar Cascade" logo={artUrl('/slots/sugar-cascade/logo.webp')} bg={artUrl('/slots/sugar-cascade/bg.webp')} wideBg button="#e0468f" base="#2a0a35" night={!!free} counter={free ? `Free spin ${free.n} / ${free.of}` : undefined}
      loaded={loaded} icons={['GUMMY', 'SCATTER', 'CHOCO', 'LOLLI', 'DONUT'].map(pic)} facts={['6 × 5', '8+ symbols pay anywhere', 'Tumbling wins', 'Rising multiplier']}
      currency={currency} onCurrency={accountCurrency === 'BOTH' && info ? (c) => { setCurrency(c); setStake(info.stakes[c][3]); setWin(0); setMsg(''); } : undefined}
      wallet={wallet} shown={held ?? wallet} stake={stake} onStake={setStake} stakes={info?.stakes[currency] ?? [stake]} maxStake={currency === 'EUR' ? 10000000 : 100000000}
      win={win} msg={msg} onMsg={setMsg} busy={busy} spin={spin} hurry={() => { pace.current = 0.35; }} banner={banner} skipBanner={skip} burst={burst} paytable={paytable}>
      <div className="s2-board" style={{ gridTemplateColumns: `repeat(${info?.cols ?? 6}, minmax(0, 1fr))` }}>
        {mult > 1 && <div className="s2-mult">×{mult}</div>}
        {grid.map((col, c) => <div key={c} className="s2-col">{col.map((s, r) => {
          const hit = pop.has(`${c}-${r}`);
          return <div key={`${gen}-${r}`} className={`s2-cell ${hit ? 'tumble-win s2-hit' : 'tumble-drop'}`} style={{ animationDelay: hit ? undefined : `${(col.length - r) * 25 + c * 15}ms` }}><img src={pic(s)} alt="" draggable={false} /></div>;
        })}</div>)}
      </div>
    </SlotFrame>
  );
};
export default TumbleSlot;
