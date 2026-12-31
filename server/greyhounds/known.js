// Films the system recognises by their file name, so nobody has to mark them by hand.
import fs from 'node:fs';

const RESULTS = JSON.parse(fs.readFileSync(new URL('./results.json', import.meta.url), 'utf8'));
export const KNOWN_SOURCE = 'Greyhounds WA - leja në pritje';

/** '20261230r04 (540p).mp4' -> { finish, endMs }, { skip: true } when a dog was missing in that race, null when the film is not known. */
export function knownFilm(name) {
  const m = /(20\d{6})\s*r0?(\d{1,2})(?!\d)/i.exec(String(name || ''));
  const r = m && RESULTS[`${m[1]}R${m[2].padStart(2, '0')}`];
  if (!r) return null;
  return r.skip ? { skip: true } : { finish: r.f, endMs: Math.round(r.end * 1000) };
}
