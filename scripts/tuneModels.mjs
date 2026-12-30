// Measures the natural return of the games in server/slots/modelGames.js with seeded rounds and writes server/slots/modelTune.js,
// so that every game returns about 95%. Every prize grows with the factor, so one measurement is enough; a second pass, with other
// numbers, gives the published figure.   Run:  node scripts/tuneModels.mjs [rounds] [models or ids]
import fs from 'node:fs';
import { mulberry32 } from '../server/raceOdds.js';
const N = Number(process.argv[2]) || 1_000_000; const file = new URL('../server/slots/modelTune.js', import.meta.url);
const { MODEL_GAMES } = await import('../server/slots/modelGames.js'); const { TUNE } = await import('../server/slots/modelTune.js');
const only = process.argv[3]?.split(','); // optional: models or ids, the others keep their figures
const out = { ...TUNE };
for (const [i, g] of MODEL_GAMES.entries()) {
  if (only && !only.includes(g.model) && !only.includes(g.id)) continue;
  const run = (seed) => { const r = mulberry32(seed); const rng = (n) => Math.floor(r() * n); let paid = 0; let hit = 0; let free = 0; let max = 0; for (let k = 0; k < N; k += 1) { const x = g.play(rng); paid += x.totalMultiplier; if (x.totalMultiplier > 0) hit += 1; if (x.freeSpins || x.frames.some((f) => f.kind !== 'spin' && f.kind !== 'fall' && f.kind !== 'walk')) free += 1; if (x.totalMultiplier > max) max = x.totalMultiplier; } return { rtp: paid / N, hit: hit / N, free: free / N, max }; };
  const now = TUNE[g.id]?.t ?? 1; const a = run(1000 + i); const t = Number(((now * 0.95) / a.rtp).toPrecision(5)); const b = run(5000 + i); const rtp = Number(((b.rtp * t) / now * 100).toFixed(1));
  out[g.id] = { t, rtp };
  console.log(g.id.padEnd(18), g.model.padEnd(9), 't', String(t).padEnd(9), 'rtp', rtp, 'hit', (a.hit * 100).toFixed(1), '% feature 1 in', Math.round(1 / a.free), 'max', Math.round((Math.max(a.max, b.max) * t) / now));
}
fs.writeFileSync(file, `// Written by scripts/tuneModels.mjs\nexport const TUNE = ${JSON.stringify(out, null, 1)};\n`);
