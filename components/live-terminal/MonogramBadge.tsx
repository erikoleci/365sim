import React from 'react';
import type { Team } from '../../utils/live/types';
import { cn } from '../../utils/live/cn';

interface MonogramBadgeProps {
  team: Team;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZES = {
  sm: 'h-5 w-5 text-[9px]',
  md: 'h-6 w-6 text-[10px]',
  lg: 'h-11 w-11 text-sm',
};

/** Team identity without crest licensing: two initials in a hue derived from the club. */
const MonogramBadge: React.FC<MonogramBadgeProps> = ({ team, size = 'md', className }) => (
  <span
    aria-hidden="true"
    className={cn(
      'flex shrink-0 items-center justify-center rounded-[5px] font-bold uppercase tracking-wide ring-1',
      SIZES[size],
      className,
    )}
    style={{
      color: `hsl(${team.hue} 70% 84%)`,
      backgroundColor: `hsl(${team.hue} 40% 18%)`,
      borderColor: `hsl(${team.hue} 40% 32%)`,
    }}
  >
    {team.short.slice(0, 2)}
  </span>
);

export default MonogramBadge;
