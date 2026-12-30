import { describe, it, expect, vi } from 'vitest';
vi.mock('../server/db.js', () => ({ default: { query: vi.fn(async () => ({ rows: [] })) } }));
import { MODEL_GAMES, publicModelGame } from '../server/slots/modelGames.js';
import { MODELS, clusterWins, waysWins, lineWins, scaleFrame, HOLD_FROM, PICKS } from '../server/slots/models.js';
import { ALL_SLOTS, mayOpenSlot } from '../server/slots/all.js';
import { getCalibration, drawProfiled, outcomeScale } from '../server/casinoProfiles.js';
import { outcomeGames, simulateProfile } from '../server/casinoOutcomeGames.js';
import { mulberry32 } from '../server/raceOdds.js';

const seeded = (s) => { const r = mulberry32(s); return (n) => Math.floor(r() * n); };
const by = (m) => MODEL_GAMES.filter((g) => g.model === m);
const until = (g, ok, seed = 5) => { const rng = seeded(seed); for (let i = 0; i < 40000; i += 1) { const r = g.play(rng); if (ok(r)) return r; } throw new Error(`never seen in ${g.id}`); };

describe('the 46 games with another way to play', () => {
  it('at least three games for each of the eleven models, all different', () => {
    expect(MODEL_GAMES).toHaveLength(46); expect(MODELS).toHaveLength(11); MODELS.forEach((m) => expect(by(m).length).toBeGreaterThanOrEqual(3));
    expect(new Set(ALL_SLOTS.map((g) => g.id)).size).toBe(84); expect(new Set(ALL_SLOTS.map((g) => g.name)).size).toBe(84);
    expect(new Set(MODEL_GAMES.map((g) => JSON.stringify(g.paytable))).size).toBe(46);
  });
  it('a draft is only for the super admin', () => { const g = { draft: true }; expect(mayOpenSlot(g, false)).toBe(false); expect(mayOpenSlot(g, true)).toBe(true); expect(mayOpenSlot({}, false)).toBe(true); });
  it('the browser is not told the chances of single symbols', () => { for (const g of MODEL_GAMES) { const p = publicModelGame(g); expect(p.weights).toBeUndefined(); expect(p.coins).toBeUndefined(); expect(p.wild).toBeUndefined(); } });
  for (const g of MODEL_GAMES) {
    it(`${g.id}: frames add up to the prize, grids have the right size, the return is near the published one`, () => {
      const rng = seeded(77); let paid = 0; const n = 40000;
      for (let i = 0; i < n; i += 1) {
        const r = g.play(rng); paid += r.totalMultiplier; if (i > 1500) continue;
        expect(r.frames.reduce((a, f) => a + f.win, 0)).toBeCloseTo(r.totalMultiplier, 8);
        for (const f of r.frames) { if (f.grid) { expect(f.grid).toHaveLength(g.reels); f.grid.forEach((col, c) => { if (g.shape) expect(col).toHaveLength(g.shape[c]); else { expect(col.length).toBeGreaterThanOrEqual(2); expect(col.length).toBeLessThanOrEqual(6); } }); (f.wins || []).forEach((w) => w.cells.forEach(([c, y]) => expect([w.symbol, 'WILD']).toContain(f.grid[c][y]))); } expect(f.win).toBeGreaterThanOrEqual(0); }
      }
      expect(g.rtp).toBeGreaterThan(90); expect(g.rtp).toBeLessThan(100);
      expect(Math.abs((paid / n) * 100 - g.rtp)).toBeLessThan(g.model === 'coins' || g.model === 'collect' ? 30 : 9); // rare, large prizes in a short run
    }, 60000);
    it(`${g.id}: with the house settings (win chance 20%, return 60%) it pays exactly that`, () => {
      const cal = getCalibration(`slot:${g.id}`); expect(cal).toBeTruthy(); const r1 = seeded(9); const r2 = mulberry32(10);
      const profile = { hitFrequency: 0.2, rtp: 0.6, volatility: 3, minBet: 1, maxBet: 1e8, maxWinMultiplier: 2000 };
      const m = simulateProfile({ profile, cal, game: outcomeGames(r1)[`slot:${g.id}`], rounds: 40000, rng: r1, randFloat: r2, drawProfiled, outcomeScale });
      expect(Math.abs(m.hit - 0.2)).toBeLessThan(0.01); expect(Math.abs(m.rtp - 0.6)).toBeLessThan(0.09);
    }, 60000);
  }
  it('groups: five that touch pay, five that do not touch do not', () => {
    const g = by('cluster')[0]; const grid = Array.from({ length: 7 }, (_, c) => Array.from({ length: 7 }, (_x, r) => ((c + r) % 2 ? 'S2' : 'S3'))); expect(clusterWins(g, grid)).toHaveLength(0);
    [0, 1, 2, 3].forEach((r) => { grid[0][r] = 'S7'; }); grid[1][3] = 'WILD'; const w = clusterWins(g, grid).find((x) => x.symbol === 'S7'); expect(w).toMatchObject({ count: 5, pay: g.paytable.S7[5] });
  });
  it('ways: the prize is multiplied by the ways', () => {
    const g = by('ways')[0]; const f = (s) => [s, 'S1', 'S1', 'S1']; const grid = [['S7', 'S7', 'S2', 'S2'], ['WILD', 'S3', 'S3', 'S3'], ['S7', 'S7', 'S7', 'S4'], f('S5'), f('S5')];
    expect(waysWins(g, grid).find((w) => w.symbol === 'S7')).toMatchObject({ count: 3, ways: 6, pay: g.paytable.S7[3] * 6 });
  });
  it('both sides: a line pays from the right too, a full line only once', () => {
    const g = by('both')[0]; const row = (l) => l.map((s, c) => [c % 2 ? 'S5' : 'S6', s, c % 2 ? 'S4' : 'S3']);
    const mid = (l) => lineWins(g, row(l)).filter((w) => w.line === 0); expect(mid(['S1', 'S2', 'S7', 'S7', 'S7'])).toMatchObject([{ symbol: 'S7', count: 3 }]); expect(mid(['S7', 'S7', 'S7', 'S7', 'S7'])).toHaveLength(1);
  });
  it('coins: six start the respins, and every coin is paid at the end', () => {
    for (const g of by('coins')) { const r = until(g, (x) => x.frames.some((f) => f.kind === 'hold')); expect(r.frames[0].coins.length).toBeGreaterThanOrEqual(HOLD_FROM); const all = r.frames.flatMap((f) => f.coins || []); const end = r.frames[r.frames.length - 1]; expect(end.win).toBeCloseTo(all.reduce((a, c) => a + c.value, 0) + (end.grand || 0), 8); expect(new Set(all.map((c) => `${c.c}-${c.r}`)).size).toBe(all.length); }
  });
  it('hidden prizes: the first three of the shuffled list are paid', () => { for (const g of by('pick')) { const p = until(g, (x) => x.frames.length > 1).frames[1]; expect(p.prizes).toHaveLength(12); expect(p.win).toBeCloseTo(p.prizes.slice(0, PICKS).reduce((a, b) => a + b, 0), 8); } });
  it('walking wild: every respin moves it one reel to the left', () => { const r = until(by('walking')[0], (x) => x.frames.some((f) => f.kind === 'walk')); const i = r.frames.findIndex((f) => f.kind === 'walk'); r.frames[i].moved.forEach(([c, y]) => { expect(r.frames[i - 1].grid[c][y]).toBe('WILD'); expect(r.frames[i].grid[c - 1][y]).toBe('WILD'); }); });
  it('bombs: what a bomb or a colour ball takes away is gone, and a ball group is paid', () => {
    for (const g of by('blast')) {
      const r = until(g, (x) => x.frames.some((f) => f.blasts) && x.frames.some((f) => f.wins.some((w) => w.ball)));
      r.frames.forEach((f, i) => { const n = r.frames[i + 1]; expect(f.win).toBeCloseTo(f.wins.reduce((a, w) => a + w.pay, 0) * f.mult, 8); if (!n) return; expect(n.drop.reduce((a, b) => a + b, 0)).toBe(f.gone.length); expect(n.mult).toBe(Math.min(g.maxMult, f.mult + 1)); });
    }
  });
  it('amounts are scaled everywhere in a frame', () => { expect(scaleFrame({ kind: 'wheel', index: 1, segments: [1, 2.5], win: 2.5 }, 10)).toMatchObject({ segments: [10, 25], win: 25 }); });
});
