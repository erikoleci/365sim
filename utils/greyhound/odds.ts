/** Price helpers shared by the race card and the market list. */
import type { ForecastPair, Runner } from './types';

/** Fractions a greyhound board traditionally quotes, from 1/3 to 33/1. */
const FRACTIONS: Array<[number, number]> = [
  [1, 3], [2, 5], [1, 2], [4, 6], [4, 5], [5, 6], [10, 11], [1, 1], [11, 10], [6, 5],
  [5, 4], [11, 8], [6, 4], [13, 8], [7, 4], [15, 8], [2, 1], [9, 4], [5, 2], [11, 4],
  [3, 1], [10, 3], [7, 2], [4, 1], [9, 2], [5, 1], [11, 2], [6, 1], [13, 2], [7, 1],
  [15, 2], [8, 1], [9, 1], [10, 1], [12, 1], [14, 1], [16, 1], [20, 1], [25, 1], [33, 1],
];

/** The closest traditional fraction to a decimal price. */
export function fractional(odds: number): string {
  let best = FRACTIONS[0];
  let bestGap = Infinity;
  for (const fraction of FRACTIONS) {
    const value = fraction[0] / fraction[1] + 1;
    const gap = Math.abs(value - odds);
    if (gap < bestGap) {
      bestGap = gap;
      best = fraction;
    }
  }
  return `${best[0]}/${best[1]}`;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Win prices from each dog's share of the field. The book keeps a 12–18% margin depending on the
 * field size, the way a six-trap race is priced on a real card.
 */
export function winMarket(strengths: number[]): number[] {
  const total = strengths.reduce((sum, value) => sum + value, 0);
  const margin = 0.88 - strengths.length * 0.004;
  return strengths.map((strength) => Number(clamp(margin / (strength / total), 1.2, 66).toFixed(2)));
}

/**
 * Forecast (1st–2nd) combinations: the chance a dog wins multiplied by the chance it beats the
 * field without the winner. Pairs are returned cheapest first.
 */
export function forecastMarket(runners: Runner[]): ForecastPair[] {
  const reverse = runners.map((runner) => (runner.odds > 1 ? 1 / runner.odds : 0));
  const total = reverse.reduce((sum, value) => sum + value, 0) || 1;
  const share = new Map(runners.map((runner, index) => [runner.trap, reverse[index] / total]));

  const pairs: ForecastPair[] = [];
  for (const first of runners) {
    for (const second of runners) {
      if (first.trap === second.trap) continue;
      const pFirst = share.get(first.trap) ?? 0;
      const pSecond = share.get(second.trap) ?? 0;
      const chance = pFirst * (pSecond / Math.max(0.05, 1 - pFirst));
      const odds = Number(clamp(0.82 / Math.max(0.0025, chance), 2.5, 999).toFixed(2));
      pairs.push({ first: first.trap, second: second.trap, odds, fractional: fractional(odds) });
    }
  }
  return pairs.sort((a, b) => a.odds - b.odds).slice(0, 6);
}

export const decimalLabel = (odds: number) => odds.toFixed(2);

/** Display helper for a single price, so the board never prints an empty or clipped value. */
export const priceFromOdds = (odds: number) => (odds > 1 ? odds.toFixed(2) : '—');
