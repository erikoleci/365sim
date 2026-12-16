import React from 'react';

/**
 * The terminal ships its own icons: the app has no icon package and the board needs only a handful
 * of 16px strokes, so nothing is added to the bundle for them.
 */
type IconProps = { className?: string; strokeWidth?: number };

const base = (className?: string) => className ?? 'h-3.5 w-3.5';

export const RadioIcon: React.FC<IconProps> = ({ className, strokeWidth = 1.8 }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} className={base(className)} aria-hidden="true">
    <circle cx="12" cy="12" r="2" />
    <path d="M7.5 7.5a6.4 6.4 0 0 0 0 9M16.5 7.5a6.4 6.4 0 0 1 0 9M4.5 4.5a10.6 10.6 0 0 0 0 15M19.5 4.5a10.6 10.6 0 0 1 0 15" />
  </svg>
);

export const PauseIcon: React.FC<IconProps> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={base(className)} aria-hidden="true">
    <rect x="7" y="5" width="3.6" height="14" rx="1" />
    <rect x="13.4" y="5" width="3.6" height="14" rx="1" />
  </svg>
);

export const PlayIcon: React.FC<IconProps> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={base(className)} aria-hidden="true">
    <path d="M8 5.5v13l11-6.5z" />
  </svg>
);

export const RefreshIcon: React.FC<IconProps> = ({ className, strokeWidth = 1.9 }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} className={base(className)} aria-hidden="true">
    <path d="M20 12a8 8 0 1 1-2.6-5.9" />
    <path d="M20 4.5V10h-5.3" />
  </svg>
);

export const SearchIcon: React.FC<IconProps> = ({ className, strokeWidth = 1.9 }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} className={base(className)} aria-hidden="true">
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4 4" />
  </svg>
);

export const SlidersIcon: React.FC<IconProps> = ({ className, strokeWidth = 1.9 }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} className={base(className)} aria-hidden="true">
    <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
    <circle cx="16" cy="7" r="2" />
    <circle cx="10" cy="17" r="2" />
  </svg>
);

export const ActivityIcon: React.FC<IconProps> = ({ className, strokeWidth = 2.2 }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} className={base(className)} aria-hidden="true">
    <path d="M3 12h4l2.5-7 4 14 2.5-7h5" />
  </svg>
);

export const GoalIcon: React.FC<IconProps> = ({ className, strokeWidth = 1.8 }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} className={base(className)} aria-hidden="true">
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5l3.4 2.5-1.3 4h-4.2l-1.3-4z" />
  </svg>
);

export const CornerIcon: React.FC<IconProps> = ({ className, strokeWidth = 1.9 }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} className={base(className)} aria-hidden="true">
    <path d="M5 4v11a4 4 0 0 0 4 4h10" />
    <path d="M15 15l4 4-4 4" />
  </svg>
);

export const CardIcon: React.FC<IconProps> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={base(className)} aria-hidden="true">
    <rect x="8" y="4" width="8" height="16" rx="1.6" />
  </svg>
);

export const LayersIcon: React.FC<IconProps> = ({ className, strokeWidth = 1.8 }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} className={base(className)} aria-hidden="true">
    <path d="m12 4 8 4.5-8 4.5-8-4.5z" />
    <path d="m4 13 8 4.5 8-4.5" />
  </svg>
);

export const ArrowUpRightIcon: React.FC<IconProps> = ({ className, strokeWidth = 1.9 }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} className={base(className)} aria-hidden="true">
    <path d="M7 17 17 7M9 7h8v8" />
  </svg>
);

export const ArrowLeftIcon: React.FC<IconProps> = ({ className, strokeWidth = 1.9 }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} className={base(className)} aria-hidden="true">
    <path d="M19 12H5M11 6l-6 6 6 6" />
  </svg>
);
