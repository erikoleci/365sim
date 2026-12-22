// Odds-movement arrows. An admin's odds trim (-0.03 / -0.06 on every price) moves nearly every price at once by exactly that
// amount; that is a setting, not a market move, so it must not light up red / green arrows (owner 22.12.2026).
type Market = { id: string; options: { id: string; odds: number }[] };
export function isTrimShift(diffs: number[]): boolean {
  if (diffs.length < 3) return false;
  const cents = diffs.map((d) => Math.round(Math.abs(d) * 100));
  const sign = diffs[0] > 0 ? 1 : -1;
  const uniform = diffs.filter((d, i) => (d > 0 ? 1 : -1) === sign && (cents[i] === 3 || cents[i] === 6 || cents[i] === 9)).length;
  return uniform / diffs.length >= 0.8;
}
/** Updates `prev` with the current prices and returns the arrows to show (empty when the whole board just shifted by a trim). */
export function oddsFlashFor(prev: Map<string, number>, markets: Market[]): Map<string, 'up' | 'down'> {
  const flash = new Map<string, 'up' | 'down'>();
  const diffs: number[] = [];
  for (const market of markets) {
    for (const opt of market.options) {
      const key = `${market.id}-${opt.id}`;
      const last = prev.get(key);
      if (last != null && last !== opt.odds) {
        flash.set(key, opt.odds > last ? 'up' : 'down');
        diffs.push(opt.odds - last);
      }
      prev.set(key, opt.odds);
    }
  }
  return isTrimShift(diffs) ? new Map() : flash;
}
