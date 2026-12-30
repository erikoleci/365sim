import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './entrance.css';
import { artUrl } from '../artUrl';
import { useLiteMode } from '../../../utils/liteMode';

// The way into the casino: closed doors, they open, the camera goes through the hall, the name appears, the lobby is behind it.
// Once per visit (sessionStorage). It never blocks anything: the lobby loads underneath, and a tap, Escape or Skip ends it at once.
const KEY = 'casinoEntered';
const MS = 5200; const OUT = 650;
const seen = () => { try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; } };
const still = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
const ready = (src: string) => new Promise<void>((ok) => { const i = new Image(); i.onload = () => ok(); i.onerror = () => ok(); i.src = src; });

const Dust: React.FC<{ n: number }> = ({ n }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; const k = c?.getContext('2d'); if (!c || !k) return undefined;
    const d = 0.75 /* soft specks: a small canvas is enough */; const W = c.width = innerWidth * d; const H = c.height = innerHeight * d;
    const dot = document.createElement('canvas'); dot.width = dot.height = 32; const q = dot.getContext('2d')!; const g = q.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, '#fff6cf'); g.addColorStop(0.3, 'rgba(240,200,90,.8)'); g.addColorStop(1, 'rgba(212,175,55,0)'); q.fillStyle = g; q.fillRect(0, 0, 32, 32);
    const p = Array.from({ length: n }, () => ({ a: Math.random() * 6.28, r: Math.random(), s: 0.05 + Math.random() * 0.22, z: 2 + Math.random() * 9, f: Math.random() * 6 }));
    let raf = 0; const t0 = performance.now(); k.globalCompositeOperation = 'lighter';
    // specks fly out of the middle, towards the viewer
    const draw = (now: number) => { const t = (now - t0) / 1000; k.clearRect(0, 0, W, H); for (const s of p) { const q2 = (s.r + t * s.s) % 1; const e = q2 * q2; const z = s.z * d * (0.4 + e * 2); k.globalAlpha = Math.min(1, q2 * 3) * (1 - q2) * (0.7 + 0.3 * Math.sin(t * 5 + s.f)) * 1.4; k.drawImage(dot, W / 2 + Math.cos(s.a) * e * W * 0.75 - z / 2, H * 0.5 + Math.sin(s.a) * e * H * 0.75 - z / 2, z, z); } raf = requestAnimationFrame(draw); };
    raf = requestAnimationFrame(draw); return () => cancelAnimationFrame(raf);
  }, [n]);
  return <canvas ref={ref} className="en-dust" aria-hidden />;
};

const Entrance: React.FC = () => {
  const [on, setOn] = useState(() => !seen() && !still());
  const [go, setGo] = useState(false); const [out, setOut] = useState(false);
  const lite = useLiteMode(); const skip = useRef<HTMLButtonElement>(null);
  const end = () => setOut(true);
  useEffect(() => {
    if (!on) return undefined;
    try { sessionStorage.setItem(KEY, '1'); } catch { /* private mode: it plays again next time */ }
    let live = true; const prev = document.body.style.overflow; document.body.style.overflow = 'hidden'; skip.current?.focus({ preventScroll: true });
    // Start when the pictures are here, but never keep anybody waiting for more than 1.8 s.
    const hall = innerWidth < innerHeight ? 'hall-tall' : 'hall';
    void Promise.race([Promise.all(['door-l', 'door-r', hall].map((f) => ready(artUrl(`/casino/hall/${f}.webp`)))), new Promise((ok) => { window.setTimeout(ok, 1800); })]).then(() => { if (live) setGo(true); });
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') end(); }; window.addEventListener('keydown', key);
    return () => { live = false; document.body.style.overflow = prev; window.removeEventListener('keydown', key); };
  }, [on]);
  useEffect(() => { if (!go) return undefined; const id = window.setTimeout(end, MS - OUT); return () => window.clearTimeout(id); }, [go]);
  useEffect(() => { if (!out) return undefined; const id = window.setTimeout(() => setOn(false), OUT); return () => window.clearTimeout(id); }, [out]);
  if (!on) return null;
  const url = (f: string) => ({ ['--pic' as string]: `url(${artUrl(`/casino/hall/${f}.webp`)})` }) as React.CSSProperties;
  return createPortal(
    <div className={`en${go ? ' go' : ''}${out ? ' out' : ''}${lite ? ' lite' : ''}`} role="dialog" aria-label="Casino 365SIM" onClick={end}>
      <div className="en-hall wide" style={url('hall')} /><div className="en-hall tall" style={url('hall-tall')} />
      <div className="en-shade" /><div className="en-rays" aria-hidden />
      {go && <Dust n={lite ? 18 : 70} />}
      <div className="en-title"><span className="en-c">Casino</span><b data-t="365SIM">365SIM</b><i>Enter the experience</i></div>
      <div className="en-doors" aria-hidden><div className="en-leaf l" style={url('door-l')} /><div className="en-leaf r" style={url('door-r')} /></div>
      <div className="en-seam" aria-hidden /><div className="en-flash" aria-hidden />
      <button ref={skip} type="button" className="en-skip" onClick={(e) => { e.stopPropagation(); end(); }}>Skip animation</button>
    </div>, document.body);
};
export default Entrance;
