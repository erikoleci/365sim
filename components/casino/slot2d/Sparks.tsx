import React, { useEffect, useRef } from 'react';

// One canvas over the whole game: a few embers that always float up, and a shower of coins + sparks for wins (`burst` = {id, power}).
interface Bit { x: number; y: number; vx: number; vy: number; s: number; r: number; vr: number; life: number; kind: 0 | 1 | 2; c: string }
const GLINT = ['#ffe9a8', '#ffc24a', '#ff8a2b', '#ff5a2b', '#fff'];

// One coin, drawn once; turning it on its edge only makes the copy narrower.
let coinPic: HTMLCanvasElement | null = null;
const coinOf = () => {
  if (coinPic) return coinPic; const c = document.createElement('canvas'); c.width = 96; c.height = 96; const g = c.getContext('2d')!; g.scale(2, 2); const disc = (r: number, f: string | CanvasGradient) => { g.fillStyle = f; g.beginPath(); g.arc(24, 24, r, 0, 7); g.fill(); };
  const m = g.createLinearGradient(0, 3, 0, 45); m.addColorStop(0, '#fff3c0'); m.addColorStop(0.45, '#f0b429'); m.addColorStop(1, '#8f5408'); disc(23, '#8a4a00'); disc(20.5, m); g.strokeStyle = 'rgba(120,66,4,.7)'; g.lineWidth = 2; g.beginPath(); g.arc(24, 24, 14.5, 0, 7); g.stroke();
  coinPic = c; return c;
};

/** `calm` = the reels turn: no embers, so that every bit of speed goes to the reels. */
const Sparks: React.FC<{ burst: { id: number; power: number }; lite: boolean; calm?: boolean }> = ({ burst, lite, calm }) => {
  const still = useRef(false); still.current = !!calm;
  const ref = useRef<HTMLCanvasElement>(null);
  const bits = useRef<Bit[]>([]);
  useEffect(() => {
    const c = ref.current!; const w = c.clientWidth; const h = c.clientHeight;
    if (!burst.power) return;
    const n = Math.round((lite ? 14 : 36) * burst.power);
    for (let i = 0; i < n; i += 1) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2; const v = h * (0.55 + Math.random() * 0.75); const coin = i % 3 > 0;
      bits.current.push({ x: w / 2 + (Math.random() - 0.5) * w * 0.25, y: h * 0.5, vx: Math.cos(a) * v * 0.9, vy: Math.sin(a) * v, s: coin ? 9 + Math.random() * 9 : 1.5 + Math.random() * 2.5, r: Math.random() * 6, vr: 4 + Math.random() * 8, life: 3, kind: coin ? 1 : 2, c: GLINT[i % GLINT.length] });
    }
  }, [burst, lite]);
  useEffect(() => {
    const c = ref.current!; const g = c.getContext('2d')!; let raf = 0; let last = 0; let empty = false;
    let k = 1; const size = () => { k = Math.min(lite ? 1.5 : 2, window.devicePixelRatio || 1); c.width = Math.round(c.clientWidth * k); c.height = Math.round(c.clientHeight * k); g.setTransform(k, 0, 0, k, 0, 0); };
    size(); const ro = new ResizeObserver(size); ro.observe(c);
    const tick = (now: number) => {
      const dt = Math.min(0.05, last ? (now - last) / 1000 : 0); last = now; const w = c.width / k; const h = c.height / k; const list = bits.current;
      if (!lite && !still.current && list.length < 400 && Math.random() < dt * 7) list.push({ x: Math.random() * w, y: h + 8, vx: 0, vy: -h * (0.08 + Math.random() * 0.12), s: 1.5 + Math.random() * 2.6, r: Math.random() * 6, vr: 1 + Math.random() * 2, life: 9, kind: 0, c: '#ff9a3d' });
      if (list.length || !empty) {
        g.clearRect(0, 0, w, h); empty = list.length === 0; c.style.visibility = empty ? 'hidden' : 'visible'; // an empty sheet over the page costs time too
        for (const b of list) {
          b.life -= dt; b.r += b.vr * dt; b.x += b.vx * dt; b.y += b.vy * dt;
          if (b.kind === 0) { b.x += Math.sin(b.r) * 14 * dt; g.globalAlpha = Math.min(0.85, b.life / 4); g.fillStyle = b.c; g.beginPath(); g.arc(b.x, b.y, b.s, 0, 7); g.fill(); }
          else {
            b.vy += h * 1.35 * dt; g.globalAlpha = 1;
            if (b.kind === 2) { g.fillStyle = b.c; g.beginPath(); g.arc(b.x, b.y, b.s, 0, 7); g.fill(); }
            else {
              const f = Math.abs(Math.cos(b.r)) * 0.9 + 0.1; // a coin turning on its edge
              const d = (b.s + 1.5) * 2; g.drawImage(coinOf(), b.x - (d * f) / 2, b.y - d / 2, d * f, d);
            }
          }
        }
        g.globalAlpha = 1; bits.current = list.filter((b) => b.life > 0 && b.y < h + 30 && b.y > -h);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [lite]);
  return <canvas ref={ref} className="s2-sparks" aria-hidden />;
};
export default React.memo(Sparks);
