import React, { useEffect, useState } from 'react';

// Pictures that do not give up: a phone that loses the signal for a moment, or a site that is just being updated, must not leave
// a player in front of broken pictures. Every try after the first has another address, so a bad answer is never read from the cache.
const WAIT = [500, 1000, 2000, 3500, 6000, 9000, 12000, 15000, 20000, 20000]; // about a minute and a half
const again = (src: string, n: number) => (!n || src.startsWith('data:') ? src : `${src}${src.includes('?') ? '&' : '?'}r=${n}`);
const nap = (ms: number) => new Promise((ok) => window.setTimeout(ok, ms));
const once = (src: string) => new Promise<HTMLImageElement>((ok, bad) => {
  const i = new Image(); const t = window.setTimeout(() => { i.onload = null; i.onerror = null; i.src = ''; bad(new Error('slow')); }, 25000);
  i.onload = () => { window.clearTimeout(t); ok(i); }; i.onerror = () => { window.clearTimeout(t); bad(new Error('failed')); }; i.src = src;
});

export async function loadPicture(src: string, live: () => boolean = () => true): Promise<HTMLImageElement> {
  for (let n = 0; ; n += 1) {
    try { return await once(again(src, n)); } catch {
      if (n >= WAIT.length || !live()) throw new Error('No connection to the game. Tap to try again.');
      await nap(WAIT[n]); if (!live()) throw new Error('closed');
    }
  }
}

/** An <img> that stays invisible until it is there, and keeps trying. */
export const Pic: React.FC<React.ImgHTMLAttributes<HTMLImageElement> & { src: string }> = ({ src, style, ...rest }) => {
  const [n, setN] = useState(0); const [there, setThere] = useState(false); const [failed, setFailed] = useState(false);
  useEffect(() => { setN(0); setThere(false); setFailed(false); }, [src]);
  useEffect(() => { if (!failed || n >= WAIT.length) return undefined; const t = window.setTimeout(() => { setFailed(false); setN(n + 1); }, WAIT[n]); return () => window.clearTimeout(t); }, [failed, n]);
  return <img {...rest} src={again(src, n)} onLoad={() => setThere(true)} onError={() => { setThere(false); setFailed(true); }} style={there ? style : { ...style, visibility: 'hidden' }} />;
};
