// Prints the natural RTP of every slot and the scale that would bring it to the target (default 95%).
//   node scripts/tuneSlots.mjs [target] [only,ids]
// The figure is exact for every game (see exactRtp).
import { SLOT_GAMES } from '../server/slots/games.js';
import { exactRtp } from '../server/slots/engine.js';
const target = Number(process.argv[2]) || 95;
const only = process.argv[3] ? process.argv[3].split(',') : null;
for (const g of SLOT_GAMES) {
  if (only && !only.includes(g.id)) continue;
  const { rtp } = exactRtp(g); const how = 'exact';
  console.log(g.id.padEnd(18), `${g.reels}x${g.rows}/${g.lines}L`, 'scale', g.tuneScale, 'RTP', (rtp * 100).toFixed(3) + '%', `(${how})`, '-> suggested scale', ((g.tuneScale * target) / (rtp * 100)).toFixed(4));
}
