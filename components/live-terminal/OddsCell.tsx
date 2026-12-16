import React from 'react';
import { price } from '../../utils/live/format';
import { cn } from '../../utils/live/cn';

interface OddsCellProps {
  label?: string;
  hint?: string;
  value: number;
  tick?: 'up' | 'down';
  closed?: boolean;
  subdued?: boolean;
  className?: string;
}

/** One price. A moved price flashes: lime when it lengthened, red when it shortened. */
const OddsCell: React.FC<OddsCellProps> = ({ label, hint, value, tick, closed, subdued, className }) => {
  const disabled = !value || closed;
  return (
    <div
      className={cn(
        'flex h-8 items-center justify-between gap-1 rounded border border-brand-divider px-1.5 font-mono text-[11px] tabular-nums transition-colors',
        disabled ? 'border-brand-divider/60 bg-brand-panel/40 text-brand-textMuted/60' : 'bg-black/20 text-brand-text',
        subdued && !disabled && 'text-brand-textMuted',
        tick === 'up' && 'lt-tick-up border-brand-accent/60',
        tick === 'down' && 'lt-tick-down border-red-500/50',
        className,
      )}
      title={label ? `${label}${hint ? ` • ${hint}` : ''}: ${price(value)}` : price(value)}
    >
      {label ? (
        <span className="truncate text-[9px] uppercase tracking-wide text-brand-textMuted">{label}</span>
      ) : null}
      <span className={cn('ml-auto', tick === 'up' && 'text-brand-accent', tick === 'down' && 'text-red-400')}>
        {price(value)}
      </span>
    </div>
  );
};

export default OddsCell;
