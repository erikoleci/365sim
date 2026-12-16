import React from 'react';
import type { OddsPoint } from '../../utils/live/types';

interface OddsChartProps {
  history: OddsPoint[];
  homeShort: string;
  awayShort: string;
  height?: number;
}

/**
 * Price movement drawn with plain SVG: no chart dependency is added to the bundle for two lines.
 * Home is lime, away is sky-blue, the x axis is the match minute.
 */
const OddsChart: React.FC<OddsChartProps> = ({ history, homeShort, awayShort, height = 150 }) => {
  const points = history.length > 1 ? history : [...history, ...history];

  if (points.length === 0) {
    return (
      <div className="flex h-32 items-center justify-center text-[11px] text-brand-textMuted">
        Nuk ka histori çmimesh ende.
      </div>
    );
  }

  const width = 320;
  const padding = { top: 10, right: 8, bottom: 16, left: 28 };
  const values = points.flatMap((point) => [point.home, point.away]).filter((value) => value > 0);
  const minValue = Math.min(...values);
  const maxValue = Math.max(...values);
  const span = Math.max(0.4, maxValue - minValue);
  const low = minValue - span * 0.12;
  const high = maxValue + span * 0.12;
  const minutes = points.map((point) => point.minute);
  const minMinute = Math.min(...minutes);
  const maxMinute = Math.max(...minutes, minMinute + 5);

  const x = (minute: number) =>
    padding.left + ((minute - minMinute) / (maxMinute - minMinute)) * (width - padding.left - padding.right);
  const y = (value: number) =>
    padding.top + (1 - (value - low) / (high - low)) * (height - padding.top - padding.bottom);

  const line = (key: 'home' | 'away') =>
    points
      .map((point, index) => `${index === 0 ? 'M' : 'L'} ${x(point.minute).toFixed(1)} ${y(point[key]).toFixed(1)}`)
      .join(' ');

  return (
    <div className="w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full"
        role="img"
        aria-label={`Lëvizja e koeficientëve: ${homeShort} dhe ${awayShort}`}
      >
        {[0, 0.5, 1].map((ratio) => {
          const value = high - ratio * (high - low);
          const lineY = padding.top + ratio * (height - padding.top - padding.bottom);
          return (
            <g key={ratio}>
              <line
                x1={padding.left}
                x2={width - padding.right}
                y1={lineY}
                y2={lineY}
                stroke="#4e4e4e"
                strokeDasharray="2 4"
              />
              <text x={2} y={lineY + 3} fill="#a3a3a3" fontSize="8" fontFamily="monospace">
                {value.toFixed(2)}
              </text>
            </g>
          );
        })}
        <path d={line('home')} fill="none" stroke="#26ffbe" strokeWidth="1.6" />
        <path d={line('away')} fill="none" stroke="#7dd3fc" strokeWidth="1.6" />
        {[minMinute, Math.round((minMinute + maxMinute) / 2), maxMinute].map((minute) => (
          <text
            key={minute}
            x={x(minute)}
            y={height - 4}
            fill="#a3a3a3"
            fontSize="8"
            fontFamily="monospace"
            textAnchor="middle"
          >
            {minute}'
          </text>
        ))}
      </svg>
      <div className="flex items-center justify-center gap-3 pb-1 text-[9px] text-brand-textMuted">
        <span className="flex items-center gap-1">
          <i className="h-0.5 w-3 bg-brand-accent" /> {homeShort}
        </span>
        <span className="flex items-center gap-1">
          <i className="h-0.5 w-3 bg-sky-300" /> {awayShort}
        </span>
      </div>
    </div>
  );
};

export default OddsChart;
