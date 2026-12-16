import type { Match } from './types';

export const price = (value: number) => (value > 0 ? value.toFixed(2) : '—');

export const clock = (timestamp: number) =>
  new Intl.DateTimeFormat('sq-AL', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(timestamp));

export const totalGoals = (match: Match) => match.stats.home.goals + match.stats.away.goals;

export const totalCorners = (match: Match) => match.stats.home.corners + match.stats.away.corners;

export const totalCards = (match: Match) =>
  match.stats.home.yellow + match.stats.away.yellow + match.stats.home.red + match.stats.away.red;

export const kickoffLabel = (startsIn: number) => {
  if (startsIn <= 0) return 'Nis së shpejti';
  if (startsIn < 1) return `në ${Math.max(1, Math.round(startsIn * 60))} sek`;
  return `në ${Math.round(startsIn)} min`;
};

export const ouLine = (line: number) => line.toFixed(1);

export const minuteLabel = (match: Match): string => {
  if (match.status === 'finished') return 'FT';
  if (match.status === 'scheduled') return '—';
  if (match.status === 'halftime') return 'HT';
  return `${Math.min(90, Math.floor(match.minute))}'`;
};
