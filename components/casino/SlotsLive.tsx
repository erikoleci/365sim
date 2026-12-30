import React, { useEffect, useRef, useState } from 'react';
import { casinoLive, casinoLiveSlots, type LiveTable, type LiveWin } from '../../services/api';
import { artUrl } from './artUrl';

// "Slots Live": demo tables of the site, each with its DEMO mark (server/liveSlots.js: the real engine with the visitor's own odds),
// and under them the latest wins of real players. Nothing invented is ever shown without the mark.
const NAMES: Record<string, string> = { tumble: 'Sugar Cascade', 'sugar-cascade': 'Sugar Cascade', holdwin: 'Hold & Win' };
const title = (g: string) => (g.startsWith('slots:') ? 'Super Slots' : NAMES[g] || g.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));
const ago = (t: number) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`; };
const money = (n: number, c: string) => `${n.toLocaleString(undefined, { minimumFractionDigits: c === 'EUR' ? 2 : 0, maximumFractionDigits: 2 })} ${c === 'EUR' ? '€' : 'L'}`;

const Table = React.memo<{ t: LiveTable; delay: number; onOpen: () => void }>(({ t, delay, onOpen }) => {
  const [shown, setShown] = useState(t); const [spin, setSpin] = useState(false);
  useEffect(() => {
    if (t.round === shown.round && t.game === shown.game) return undefined;
    const a = window.setTimeout(() => setSpin(true), delay); const b = window.setTimeout(() => { setShown(t); setSpin(false); }, delay + 1100);
    return () => { window.clearTimeout(a); window.clearTimeout(b); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.round, t.game]);
  const pic = (s: string) => artUrl(`/slots/mini/${shown.game}/${s}.webp`);
  const won = !spin && shown.payout > 0;
  return (
    <button type="button" className={`sl-table${spin ? ' spin' : ''}${won ? ' won' : ''}`} onClick={onOpen} aria-label={`Play ${shown.name}`}>
      <span className="sl-head"><b>{shown.name}</b><i>DEMO</i></span>
      <span className="sl-reels" aria-hidden>{shown.grid.map((col, r) => <span key={r} className="sl-reel"><span style={{ animationDelay: `${r * -0.07}s` }}>{(spin ? [...col, ...col] : col).map((s, i) => <img key={i} src={pic(s)} alt="" width="36" height="36" decoding="async" draggable={false} />)}</span></span>)}</span>
      <span className="sl-foot"><span>{shown.player} · {money(shown.stake, shown.currency)}</span><b>{won ? `+${money(shown.payout, shown.currency)}` : ''}</b></span>
    </button>
  );
});

const SlotsLive: React.FC<{ onOpen: (id: string) => void; /** Show only wins of these games. */ only?: Set<string> }> = ({ onOpen, only }) => {
  const [tables, setTables] = useState<LiveTable[]>([]); const [wins, setWins] = useState<LiveWin[]>([]);
  const ref = useRef<HTMLElement>(null); const near = useRef(false);
  useEffect(() => {
    let on = true;
    const load = () => { if (!near.current || document.visibilityState !== 'visible') return; casinoLiveSlots().then((d) => { if (on) setTables(d.tables); }).catch(() => {}); };
    const loadWins = () => { if (near.current && document.visibilityState === 'visible') casinoLive().then((d) => { if (on) setWins(d.feed.filter((f) => f.payout > f.stake)); }).catch(() => {}); };
    // nothing is asked or moved while the section is off the screen
    const io = new IntersectionObserver((es) => { const was = near.current; near.current = es[es.length - 1].isIntersecting; if (near.current && !was) { load(); loadWins(); } }, { rootMargin: '300px' });
    if (ref.current) io.observe(ref.current);
    const a = window.setInterval(load, 4000); const b = window.setInterval(loadWins, 15000);
    return () => { on = false; io.disconnect(); window.clearInterval(a); window.clearInterval(b); };
  }, []);
  const list = (only ? wins.filter((f) => only.has(f.game) || f.game.startsWith('slots:')) : wins).slice(0, 8);
  return (
    <section ref={ref} className="sl">
      {tables.length > 0 && <><header><h3><span className="sl-dot" />Slots Live</h3></header>
        <div className="sl-grid">{tables.map((t, i) => <Table key={t.table} t={t} delay={i * 260} onOpen={() => onOpen(t.game)} />)}</div></>}
      {list.length > 0 && <div className="sl-wins"><h4>Latest wins</h4><ul>{list.map((f, i) => <li key={`${f.at}-${i}`}><span><b>{title(f.game)}</b><small>{f.player} · {ago(f.at)}</small></span><span><b>+{money(f.payout, f.currency)}</b><small>{f.multiplier.toFixed(2)}x</small></span></li>)}</ul></div>}
    </section>
  );
};
export default SlotsLive;
