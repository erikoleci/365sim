import React from 'react';
import { cn } from '../../utils/live/cn';

interface StatBarProps {
  label: string;
  home: number;
  away: number;
  format?: (value: number) => string;
  className?: string;
}

/** Shared stat row: label centred, home value left in lime, away value right in blue. */
const StatBar: React.FC<StatBarProps> = ({ label, home, away, format, className }) => {
  const total = home + away;
  const homeShare = total > 0 ? (home / total) * 100 : 50;
  const render = format ?? ((value: number) => String(value));

  return (
    <div className={cn('grid grid-cols-[42px_1fr_42px] items-center gap-3', className)}>
      <span className="text-right font-mono text-[13px] font-bold tabular-nums text-brand-text">{render(home)}</span>
      <div>
        <p className="mb-1 text-center text-[10px] uppercase tracking-wide text-brand-textMuted">{label}</p>
        <div className="flex h-1 overflow-hidden rounded-full bg-black/40">
          <div className="h-full bg-brand-accent/80" style={{ width: `${homeShare}%` }} />
          <div className="h-full bg-sky-400/70" style={{ width: `${100 - homeShare}%` }} />
        </div>
      </div>
      <span className="font-mono text-[13px] font-bold tabular-nums text-brand-text">{render(away)}</span>
    </div>
  );
};

export default StatBar;
