import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { ALL_SLOTS } from '../server/slots/all.js';
import { LOOPS } from '../components/casino/slotLoops.ts';
import { CUTS } from '../components/casino/slotAudio.ts';

// Every slot has recordings of its own; nothing is used twice.
describe('the sound of the slots', () => {
  const ids = [...ALL_SLOTS.map((g) => g.id), 'super-slots'];
  it('every slot has its music, its free spins music and its strip of effects, all different', () => {
    const seen = new Map();
    for (const id of ids) {
      expect(LOOPS[id], id).toHaveLength(2); LOOPS[id].forEach((s) => { expect(s).toBeGreaterThan(8); expect(s).toBeLessThan(60); });
      for (const f of ['base', 'free', 'fx']) { const h = createHash('md5').update(fs.readFileSync(`public/slots/snd/${id}/${f}.mp3`)).digest('hex'); expect(seen.get(h), `${id}/${f}`).toBeUndefined(); seen.set(h, id); }
    }
    expect(seen.size).toBe(ids.length * 3);
  });
  it('the effects lie one after the other on the strip', () => {
    const l = Object.values(CUTS).sort((a, b) => a[0] - b[0]); l.forEach(([from, secs], i) => { if (i) expect(from).toBeGreaterThanOrEqual(l[i - 1][0] + l[i - 1][1]); });
  });
});
