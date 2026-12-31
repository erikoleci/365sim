import { useEffect, useState } from 'react';

// "Lite" casino: no blur, no endless glow animations, no big background picture. It is switched on for phones that cannot keep up:
//  - by what the phone says about itself (few CPU cores, little memory, data saver, "reduce motion"), and
//  - by measuring: if the first seconds of a game run slower than ~35 fps, the phone is marked as slow and remembered.
// ?lite=1 / ?lite=0 in the address forces it either way (for testing).
const KEY = 'casinoLite2'; // new name: phones marked as slow by mistake are measured again
const read = (): boolean | null => { try { const v = localStorage.getItem(KEY); return v === null ? null : v === '1'; } catch { return null; } };
const save = (on: boolean) => { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* ignore */ } };

export function guessLite(): boolean {
  try {
    const q = new URLSearchParams(window.location.search).get('lite');
    if (q === '1') return true;
    if (q === '0') return false;
    const saved = read(); if (saved !== null) return saved;
    const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
    return (nav.hardwareConcurrency || 8) <= 4 || (nav.deviceMemory ?? 8) <= 3 || !!nav.connection?.saveData
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch { return false; }
}

/** Counts frames for about 2 s after a game opens; returns true when the phone is clearly too slow. */
export function measureSlow(onDone: (slow: boolean) => void): () => void {
  let raf = 0; let last = 0; let n = 0; let sum = 0; let stop = false;
  const t0 = performance.now();
  const tick = (now: number) => {
    if (stop) return;
    if (last) { const d = now - last; if (now - t0 > 600 && d < 500) { n += 1; sum += d; } }
    last = now;
    if (now - t0 < 2600) raf = requestAnimationFrame(tick);
    else onDone(n > 20 && sum / n > 28);
  };
  raf = requestAnimationFrame(tick);
  return () => { stop = true; cancelAnimationFrame(raf); };
}

export function useLiteMode(): boolean {
  const [lite, setLite] = useState(guessLite);
  useEffect(() => {
    if (lite || read() !== null) return undefined;
    return measureSlow((slow) => { if (slow) { save(true); setLite(true); } else save(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return lite;
}
