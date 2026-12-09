/** A payout multiplier for players: x0.71, x1.06, x8.86, x26.6, x1000 (never 4 decimals like the raw 0.7089). */
export function formatMultiplier(value: number | string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  const digits = n >= 100 ? 0 : n >= 10 ? 1 : 2;
  const text = n.toFixed(digits);
  return `x${text.includes('.') ? text.replace(/\.?0+$/, '') : text}`; // trailing zeros only after a decimal point: 250 stays 250
}
