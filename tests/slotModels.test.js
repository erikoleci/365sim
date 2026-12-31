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

describe('the 110 games with another way to play', () => {
  it('three or more games for each of the first eleven models, one for each of the fifteen new ones, all different', () => {
    expect(MODEL_GAMES).toHaveLength(110); expect(MODELS).toHaveLength(50); MODELS.forEach((m, i) => expect(by(m).length).toBeGreaterThanOrEqual(i < 11 ? 3 : 1));
    expect(new Set(ALL_SLOTS.map((g) => g.id)).size).toBe(115); expect(new Set(ALL_SLOTS.map((g) => g.name)).size).toBe(115);
    expect(new Set(MODEL_GAMES.map((g) => JSON.stringify(g.paytable))).size).toBe(110);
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
      expect(Math.abs((paid / n) * 100 - g.rtp)).toBeLessThan(['coins', 'collect', 'tower', 'sticky', 'cash', 'kicks', 'combo', 'wheels', 'purge', 'multiwild'].includes(g.model) ? 30 : 9); // rare, large prizes in a short run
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
  const each = (g, n, f, seed = 3) => { const rng = seeded(seed); for (let i = 0; i < n; i += 1) f(g.play(rng)); };
  const one = (m) => by(m)[0];
  it('dragon: seven cut heads open the free spins, fewer do not', () => { const g = one('heads'); let n = 0; each(g, 4000, (r) => { const last = r.frames.filter((f) => !f.free).pop(); expect(r.freeSpins).toBe(last.meter.got >= 7 ? 7 : 0); if (r.freeSpins) n += 1; }); expect(n).toBeGreaterThan(5); });
  it('fairy: the wilds she leaves are on the board, and only the board after her flight is paid', () => { let n = 0; each(one('flight'), 3000, (r) => r.frames.forEach((f, i) => { if (f.kind !== 'morph') return; n += 1; expect(r.frames[i - 1].win).toBe(0); expect(f.cells.length).toBeGreaterThanOrEqual(2); f.cells.forEach(([c, y]) => expect(f.grid[c][y]).toBe('WILD')); })); expect(n).toBeGreaterThan(100); });
  it('spring: the bubbles together are the multiplier', () => each(one('bubbles'), 3000, (r) => r.frames.forEach((f) => { expect(f.mult).toBe(f.bubbles ? f.bubbles.reduce((a, b) => a + b.x, 0) : 1); expect(f.win).toBeCloseTo(f.wins.reduce((a, w) => a + w.pay, 0) * f.mult, 8); })));
  it('castle: the multiplier is one more than the floors that stand', () => { each(one('castle'), 6000, (r) => { let floors = 0; r.frames.filter((f) => f.free).forEach((f) => { floors = Math.min(12, floors + f.specials); expect(f.mult).toBe(1 + floors); }); expect(r.frames.filter((f) => f.free).length).toBe(r.freeSpins); }); });
  it('black hole: it takes itself and the three small symbols, and nothing else', () => { let n = 0; each(one('hole'), 2000, (r) => r.frames.forEach((f) => { if (!f.hole) return; n += 1; const small = ['S1', 'S2', 'S3', 'SCATTER']; expect(f.gone.length).toBe(f.grid.flat().filter((s) => small.includes(s)).length); f.gone.forEach(([c, y]) => expect(small).toContain(f.grid[c][y])); })); expect(n).toBeGreaterThan(100); });
  it('forge: a melted group leaves one symbol of the next value', () => { const next = (s) => `S${Number(s[1]) + 1}`; each(one('forge'), 1500, (r) => r.frames.forEach((f, i) => { const n = r.frames[i + 1]; if (!n) return; f.made.forEach(([c, y], k) => { const w = f.wins.filter((x) => x.symbol !== 'S7')[k]; const below = f.gone.filter(([a, b]) => a === c && b > y).length; expect(n.grid[c][y + below]).toBe(next(w.symbol)); }); })); });
  it('ages: four equal parts, x1 x2 x3 x5', () => { const r = until(one('ages'), (x) => x.freeSpins === 8); expect(r.frames.slice(1).map((f) => f.mult)).toEqual([1, 1, 2, 2, 3, 3, 5, 5]); });
  it('glass: every break in a row climbs one step', () => { const g = MODEL_GAMES.find((x) => x.id === 'glass-breaker'); each(g, 2000, (r) => { let step = 0; r.frames.forEach((f) => { step = f.kind === 'fall' ? step + 1 : 0; expect(f.mult).toBe((f.free ? g.freeLadder : g.ladder)[Math.min(step, 4)]); }); }); });
  it('two worlds: doubled when both pay; day and night are equal in the free spins', () => { each(one('twin'), 5000, (r) => r.frames.forEach((f) => { const d = f.wins.some((w) => w.cells[0][0] < 3); const n = f.wins.some((w) => w.cells[0][0] > 2); expect(f.mult).toBe(d && n ? 2 : 1); f.wins.forEach((w) => expect(new Set(w.cells.map(([c]) => (c < 3 ? 0 : 1))).size).toBe(1)); if (f.free) expect(f.grid.slice(3)).toEqual(f.grid.slice(0, 3)); })); });
  it('hunt: a prize only when the monster has no life left', () => { let n = 0; each(one('monster'), 20000, (r) => { r.frames.forEach((f, i) => { if (f.kind === 'prize') { n += 1; expect(r.frames[i - 1].monster.hp).toBe(0); } else if (f.monster?.hp === 0) expect(r.frames[i + 1].kind).toBe('prize'); }); }); expect(n).toBeGreaterThan(20); });
  it('map: the ship moves by what was thrown and is paid where it stops', () => { let n = 0; each(one('map'), 20000, (r) => { let at = -1; r.frames.filter((f) => f.kind === 'step').forEach((f) => { n += 1; at = Math.min(13, at + f.roll); expect(f.at).toBe(at); expect(f.win).toBe(f.path[at]); expect(Math.max(...f.path)).toBe(f.path[13]); }); }); expect(n).toBeGreaterThan(200); });
  it('magnet: nothing is lost, the pulled symbols touch and pay', () => { let n = 0; const count = (g) => g.flat().filter((s) => s !== 'SCATTER').sort().join(); each(one('magnet'), 3000, (r) => r.frames.forEach((f, i) => { if (f.kind !== 'morph') return; n += 1; const b = r.frames[i - 1]; expect(b.win).toBe(0); expect(f.win).toBeGreaterThan(0); expect(f.grid.flat()).toHaveLength(49); expect(f.specials).toBe(b.specials - 1); const top = f.grid[f.magnet[0]][f.magnet[1]]; const rest = (g) => count(g).split(',').filter((s) => s !== top).join(); expect(rest(f.grid)).toBe(rest(b.grid)); })); expect(n).toBeGreaterThan(100); });
  it('sky: a win adds a row, up to six', () => each(one('sky'), 4000, (r) => r.frames.forEach((f, i) => { expect(f.grid.every((c) => c.length === f.rows)).toBe(true); if (f.grow) { expect(f.rows).toBe(r.frames[i - 1].rows + 1); expect(r.frames[i - 1].win).toBeGreaterThan(0); } else expect(f.rows).toBe(f.free ? 4 : 3); })));
  it('candy storm: groups of 7 clear a row, groups of 10 set off a bomb, the ladder is x1 x2 x3 x5', () => {
    const g = one('storm'); let rows = 0; let bombs = 0; each(g, 3000, (r) => { let step = 0; r.frames.forEach((f, i) => { step = f.kind === 'fall' ? step + 1 : 0; expect(f.mult).toBe([1, 2, 3, 5][Math.min(3, step)]); if (f.rowsGone) { rows += 1; f.rowsGone.forEach((y) => f.grid.forEach((col, c) => { if (col[y] !== 'SCATTER') expect(f.gone).toContainEqual([c, y]); })); } if (f.bomb) { bombs += 1; expect(f.gone.filter(([c, y]) => f.grid[c][y] === f.bomb).length).toBe(f.grid.flat().filter((s) => s === f.bomb).length); } if (f.gone && r.frames[i + 1]) expect(r.frames[i + 1].drop.reduce((a, b) => a + b, 0)).toBe(f.gone.length); }); expect([0, 10]).toContain(r.freeSpins); });
    expect(rows).toBeGreaterThan(50); expect(bombs).toBeGreaterThan(5);
  });
  it('empire: four wins lead to the throne, the lightning goes up to x100, the giant wild is a full square', () => {
    let giant = 0; let top = 0; let bonus = 0; each(one('empire'), 3000, (r) => { const won = r.frames.filter((f) => !f.free && f.wins.length).length; expect(r.freeSpins).toBe(won >= 4 ? 5 : 0); if (r.freeSpins) bonus += 1; r.frames.forEach((f) => { expect(f.level).toBe(f.free ? 2 : Math.min(2, Math.floor(f.meter.got / 2))); if (f.giant) { giant += 1; const { c, r: y, size } = f.giant; for (let a = 0; a < size; a += 1) for (let b = 0; b < size; b += 1) expect(f.grid[c + a][y + b]).toBe('WILD'); } (f.bubbles || []).forEach((b) => { top = Math.max(top, b.x); }); }); });
    expect(giant).toBeGreaterThan(100); expect(bonus).toBeGreaterThan(5); expect(top).toBeLessThanOrEqual(100);
  });
  it('amounts are scaled everywhere in a frame', () => { expect(scaleFrame({ kind: 'wheel', index: 1, segments: [1, 2.5], win: 2.5 }, 10)).toMatchObject({ segments: [10, 25], win: 25 }); expect(scaleFrame({ kind: 'step', path: [1, 3], at: 1, win: 3 }, 10)).toMatchObject({ path: [10, 30], win: 30 }); });
});

// The words of the opening screen are made for every model at once: a game without a fixed shape must not break them.
describe('the words of the model games', () => {
  it('are there for every game', async () => {
    const { modelFacts, howItPlays, freeNoteOf } = await import('../components/casino/slot2d/modelText.ts');
    for (const g of MODEL_GAMES) { const pub = publicModelGame(g); expect(modelFacts(pub).every((x) => x && !/undefined|NaN/.test(x))).toBe(true); expect(howItPlays(pub).length).toBeGreaterThan(20); expect(typeof freeNoteOf(pub)).toBe('string'); }
    expect(modelFacts(publicModelGame(MODEL_GAMES.find((g) => g.id === 'juicy-777-3d')))).toContain('27 ways');
  });
});

// ./models3.js: what makes each of the new ways what it is.
describe('the older games play in ways of their own', () => {
  const g = (id) => MODEL_GAMES.find((x) => x.id === id);
  it('book: the chosen symbol fills whole reels', () => { const r = until(g('pharaoh-gold'), (x) => x.frames.some((f) => f.kind === 'morph')); const f = r.frames.find((x) => x.kind === 'morph'); expect(f.grid.filter((l) => l.every((s) => s === f.chosen)).length).toBeGreaterThanOrEqual(2); });
  it('lock: what is kept does not change, only the last board pays', () => { const r = until(g('diamond-rush'), (x) => x.frames.filter((f) => f.kind === 'lock').length > 1); r.frames.forEach((f, i) => { if (f.kind !== 'lock') return; f.keep.forEach(([c, y]) => expect(f.grid[c][y]).toBe(r.frames[i - 1].grid[c][y])); expect(r.frames[i - 1].win).toBe(0); }); });
  it('linked reels show the same; the mirror is a mirror', () => { const f = until(g('lucky-dragon'), (x) => x.frames[0].linked?.length > 2).frames[0]; f.linked.forEach((c) => expect(f.grid[c]).toEqual(f.grid[f.linked[0]])); const m = until(g('golden-lady'), (x) => x.frames[0].linked).frames[0].grid; expect(m[4]).toEqual(m[0]); expect(m[3]).toEqual(m[1]); });
  it('sticky wilds stay to the end', () => { const r = until(g('mystic-wolf'), (x) => x.freeSpins && x.frames.at(-1).stuck.length > 1); r.frames.forEach((f) => (f.stuck ?? []).forEach(([c, y]) => expect(f.grid[c][y]).toBe('WILD'))); });
  it('swap and shuffle only move symbols', () => { const r = until(g('space-odyssey'), (x) => x.frames[1]?.kind === 'swap'); const sorted = (f) => f.grid.flat().sort(); expect(sorted(r.frames[1])).toEqual(sorted(r.frames[0])); const s = until(g('jester-jackpot'), (x) => x.frames[1]?.kind === 'morph'); expect(sorted(s.frames[1])).toEqual(sorted(s.frames[0])); });
  it('mystery places all open as one symbol', () => { const r = until(g('merlin-spell'), (x) => x.frames[1]?.kind === 'morph'); const [a, b] = r.frames; const open = b.cells.map(([c, y]) => { expect(a.grid[c][y]).toBe('Q'); return b.grid[c][y]; }); expect(new Set(open).size).toBe(1); });
  it('cash is paid only with the collector, and all of it', () => { const r = until(g('money-rush'), (x) => x.frames[1]?.kind === 'cash' && !x.freeSpins); const who = r.frames[0].grid.flat().filter((s) => s === 'WILD').length; expect(r.frames[1].win).toBeCloseTo(r.frames[0].coins.reduce((a, c) => a + c.value, 0) * who, 6); expect(until(g('money-rush'), (x) => x.frames[0].coins.length > 1 && x.frames.length === 1).frames[0].grid.flat()).not.toContain('WILD'); });
  it('penalties: every goal in a row pays more, a miss pays nothing', () => { const f = until(g('football-fever'), (x) => x.frames[1]?.kicks?.slice(0, 2).every(Boolean)).frames[1]; expect(f.prizes[1]).toBeGreaterThan(f.prizes[0]); f.kicks.forEach((ok, i) => expect(f.prizes[i] > 0).toBe(ok)); });
  it('combo: every win shifts up', () => { const r = until(g('night-racer'), (x) => x.frames.length > 3 && !x.frames.some((f) => f.flag)); r.frames.forEach((f, i) => { expect(f.mult).toBe(g('night-racer').gears[Math.min(5, i)]); expect(f.win > 0).toBe(i < r.frames.length - 1); }); });
});
