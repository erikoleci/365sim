import React, { useState } from 'react';

// Picture of a game: the provider's own thumbnail when the API gives one, otherwise a neutral cover drawn here from the title
// (a geometric pattern, never an imitation of the real artwork).
const HUES: [string, string][] = [['#5b21b6', '#f3cf6a'], ['#7e1d5f', '#ffc46b'], ['#1e3a8a', '#e9c46a'], ['#065f56', '#f0d890'], ['#7c2d12', '#ffd27a'], ['#4c1d95', '#f5a8d0'], ['#134e6f', '#ffe08a'], ['#6b1a33', '#f3cf6a']];
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

const Motif: React.FC<{ k: number; c: string }> = ({ k, c }) => {
  const s = { fill: 'none', stroke: c, strokeWidth: 1.2 };
  if (k === 0) return <g {...s}>{range(24).map((i) => <line key={i} x1="100" y1="96" x2={100 + 190 * Math.cos((i * Math.PI) / 12)} y2={96 + 190 * Math.sin((i * Math.PI) / 12)} />)}<circle cx="100" cy="96" r="34" fill={c} fillOpacity=".22" /></g>;
  if (k === 1) return <g {...s}>{range(7).map((i) => <circle key={i} cx="100" cy="96" r={14 + i * 17} />)}</g>;
  if (k === 2) return <g {...s}>{range(6).map((i) => <rect key={i} x={100 - 14 - i * 15} y={96 - 14 - i * 15} width={28 + i * 30} height={28 + i * 30} transform="rotate(45 100 96)" />)}</g>;
  if (k === 3) return <g {...s}>{range(9).map((i) => <path key={i} d={`M-10 ${30 + i * 20} q 27 -26 55 0 t 55 0 t 55 0 t 55 0`} />)}</g>;
  if (k === 4) return <g {...s}>{range(6).map((i) => <path key={i} d={`M${20 + i * 13} 190 V${100} a${80 - i * 13} ${80 - i * 13} 0 0 1 ${160 - i * 26} 0 V190`} />)}</g>;
  return <g {...s}>{range(6).flatMap((y) => range(6).map((x) => <circle key={`${x}-${y}`} cx={x * 40 + (y % 2 ? 20 : 0)} cy={y * 32 + 12} r="20" />))}</g>;
};

const GameCover: React.FC<{ name: string; image: string | null; vendor: string }> = ({ name, image, vendor }) => {
  const [broken, setBroken] = useState(false);
  if (image && !broken) return <img className="ag-img" src={image} alt="" loading="lazy" referrerPolicy="no-referrer" draggable={false} onError={() => setBroken(true)} />;
  const h = hash(vendor + name); const [bg, gold] = HUES[h % HUES.length];
  return (
    <div className="ag-cover" style={{ ['--c1' as string]: bg, ['--c2' as string]: gold } as React.CSSProperties} aria-hidden>
      <svg viewBox="0 0 200 250" preserveAspectRatio="xMidYMid slice"><g opacity=".42"><Motif k={(h >>> 8) % 6} c={gold} /></g></svg>
      <span className="ag-cover-t" data-long={name.length > 18 ? 1 : 0}>{name}</span>
    </div>
  );
};
export default GameCover;
