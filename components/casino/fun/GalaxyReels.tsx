import React, { useEffect, useRef, useState } from 'react';
import FunBet from './FunBet';
import { fmtCoins, getCoins, setCoins } from './coins';
import { GALAXY, galaxyPay, scoreGalaxy, spinGalaxy } from './funMath';
import { randomInt } from './rush/shims/crypto';

// Reel animation from github.com/johakr/html5-slot-machine (MIT, (c) 2017 Johannes Kronmueller), ported to React.
// Its pictures are not used; the symbols are 365sim's own.
const src = (s: number) => `/slots/sym/space-odyssey/${GALAXY[s]}.webp`;
const factor = (idx: number) => 1 + (idx / 2) ** 2;

class Reel {
  private box: HTMLDivElement;
  constructor(host: HTMLElement, private idx: number, first: number[]) {
    this.box = document.createElement('div');
    this.box.style.position = 'relative';
    host.replaceChildren(this.box);
    first.forEach((s) => this.box.appendChild(this.img(s)));
  }
  private img(s: number) {
    const d = document.createElement('div'); d.className = 'fun-cell'; d.dataset.sym = String(s);
    const i = new Image(); i.src = src(s); i.alt = GALAXY[s].toLowerCase(); i.draggable = false; d.appendChild(i); return d;
  }
  async spin(next: number[], fast: boolean) {
    const extra = Math.floor(factor(this.idx)) * 10;
    for (let i = 0; i < extra - 3; i += 1) this.box.appendChild(this.img(randomInt(0, GALAXY.length)));
    next.forEach((s) => this.box.appendChild(this.img(s)));
    const ms = fast ? 1 : factor(this.idx) * 700;
    const to = -(this.box.scrollHeight - this.box.parentElement!.clientHeight);
    const a = this.box.animate([{ top: '0px', filter: 'blur(0)' }, { filter: 'blur(2px)', offset: 0.5 }, { top: `${to}px`, filter: 'blur(0)' }], { duration: ms, easing: 'ease-in-out' });
    await Promise.race([a.finished.catch(() => undefined), new Promise((r) => setTimeout(r, ms + 80))]);
    while (this.box.children.length > 3) this.box.firstChild!.remove();
    a.cancel();
  }
}

const GalaxyReels: React.FC = () => {
  const hosts = useRef<(HTMLDivElement | null)[]>([]);
  const reels = useRef<Reel[]>([]);
  const alive = useRef(true);
  const [bet, setBet] = useState(100);
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false);
  const [msg, setMsg] = useState('3 or more reels in a row from the left win. 243 ways.');
  const [won, setWon] = useState(0);
  useEffect(() => {
    alive.current = true;
    const first = spinGalaxy();
    reels.current = hosts.current.map((h, i) => new Reel(h!, i, first[i]));
    return () => { alive.current = false; };
  }, []);

  const spin = async () => {
    if (busy || getCoins() < bet) { setAuto(false); return; }
    setBusy(true); setWon(0); setMsg('Good luck!');
    hosts.current.forEach((h) => h?.querySelectorAll('.fun-hit').forEach((e) => e.classList.remove('fun-hit')));
    const grid = spinGalaxy(); const res = scoreGalaxy(grid); const pay = Math.round(bet * res.mult);
    setCoins(getCoins() - bet);
    const fast = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    await Promise.all(reels.current.map((r, i) => r.spin(grid[i], fast)));
    setCoins(getCoins() + pay); // paid even if the player has already left the page
    if (!alive.current) return;
    res.wins.forEach((w) => hosts.current.slice(0, w.reels).forEach((h) => h?.querySelectorAll(`[data-sym="${w.sym}"]`).forEach((e) => e.classList.add('fun-hit'))));
    setWon(pay); setMsg(pay ? `${res.wins.map((w) => `${w.reels} × ${GALAXY[w.sym]}`).join(' · ')}` : 'No win this time.');
    setBusy(false);
  };
  useEffect(() => {
    if (!auto || busy) return undefined;
    const t = window.setTimeout(spin, won ? 1300 : 500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, busy]);

  return (
    <div className="max-w-3xl mx-auto">
      <div className="rounded-2xl p-2 sm:p-4 border border-violet-400/40" style={{ background: '#0b0722 url(/slots/sym/space-odyssey/bg.webp) center/cover' }}>
        <div className="grid grid-cols-5 gap-1 sm:gap-2">
          {[0, 1, 2, 3, 4].map((i) => <div key={i} ref={(e) => { hosts.current[i] = e; }} className="fun-reel" />)}
        </div>
      </div>
      <div className="text-center mt-3 min-h-[3.5rem]" aria-live="polite">
        {won > 0 && <div className="text-2xl font-black text-rush-brand">+{fmtCoins(won)} coins</div>}
        <div className="text-sm text-slate-300">{msg}</div>
      </div>
      <FunBet bet={bet} onBet={setBet} busy={busy} onPlay={spin} />
      <label className="flex items-center justify-center gap-2 mt-3 text-sm text-slate-200"><input type="checkbox" className="w-5 h-5" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Autoplay</label>
      <details className="mt-4 text-sm text-slate-300"><summary className="cursor-pointer text-center">Paytable (× bet, per way)</summary>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3">{GALAXY.map((g, i) => <div key={g} className="flex items-center gap-2 bg-black/40 rounded-lg p-2"><img src={src(i)} alt={g.toLowerCase()} className="w-10 h-10 object-contain" /><span className="tabular-nums">5: {galaxyPay(i, 5)}<br />4: {galaxyPay(i, 4)}<br />3: {galaxyPay(i, 3)}</span></div>)}</div>
      </details>
    </div>
  );
};
export default GalaxyReels;
