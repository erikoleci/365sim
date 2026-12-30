import React, { useEffect, useRef } from 'react';

// The scene behind the reels, painted once on a canvas: blur, darkness and the violet light of the free spins are part of the picture.
// As CSS filters they were worked out again on every frame of a spin, which made phones stutter.
const SlotBg: React.FC<{ src: string; soft?: number; night?: boolean }> = ({ src, soft = 0, night }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true; const i = new Image();
    i.onload = () => {
      const c = ref.current; const g = c?.getContext('2d'); if (!live || !c || !g) return;
      const w = i.naturalWidth || 1600; const h = i.naturalHeight || 900; c.width = soft ? 480 : w; c.height = Math.round((c.width * h) / w); g.imageSmoothingQuality = 'high';
      if (soft) { // blur = a tiny copy stretched out again
        const t = document.createElement('canvas'); t.width = soft; t.height = Math.max(1, Math.round((soft * h) / w)); const q = t.getContext('2d')!; q.imageSmoothingQuality = 'high'; q.drawImage(i, 0, 0, t.width, t.height);
        const m = document.createElement('canvas'); m.width = soft * 4; m.height = t.height * 4; const e = m.getContext('2d')!; e.imageSmoothingQuality = 'high'; e.drawImage(t, 0, 0, m.width, m.height); g.drawImage(m, 0, 0, c.width, c.height);
      } else g.drawImage(i, 0, 0, w, h);
      if (night) { g.globalCompositeOperation = 'color'; g.fillStyle = '#5a28b8'; g.globalAlpha = 0.75; g.fillRect(0, 0, c.width, c.height); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; }
      g.fillStyle = `rgba(0,0,0,${night ? 0.38 : soft ? 0.16 : 0.1})`; g.fillRect(0, 0, c.width, c.height);
      const s = g.createRadialGradient(c.width / 2, c.height * 0.45, c.height * 0.3, c.width / 2, c.height * 0.45, c.width * 0.66); s.addColorStop(0, 'rgba(8,1,3,0)'); s.addColorStop(1, 'rgba(8,1,3,.6)'); g.fillStyle = s; g.fillRect(0, 0, c.width, c.height);
    };
    i.src = src; return () => { live = false; };
  }, [src, soft, night]);
  return <canvas ref={ref} className="s2-bg" aria-hidden />;
};
export default React.memo(SlotBg);
