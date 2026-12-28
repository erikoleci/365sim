// Browser stand-in for the two node:crypto functions the games use.
export function randomBytes(n: number): Uint8Array { return crypto.getRandomValues(new Uint8Array(n)); }
/** Uniform integer in [min, max) (rejection sampling, no modulo bias). */
export function randomInt(min: number, max?: number): number {
  const lo = max === undefined ? 0 : min;
  const range = (max === undefined ? min : max) - lo;
  const limit = Math.floor(0x100000000 / range) * range;
  const buf = new Uint32Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
  return lo + (buf[0] % range);
}
