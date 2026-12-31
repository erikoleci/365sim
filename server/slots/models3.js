// Twenty more ways to play (the classic games that all used to play alike), on the same terms as ./models.js: pure, randomness
// injected, a round is a list of frames whose `win`s add up to the prize. Frames that are new here:
//   kind 'lock'   the winners stay, every other place turns again      kind 'swap'   two reels change places (`reels`)
//   kind 'cash'   the collector takes every cash symbol (`to`)         kind 'kicks'  penalty kicks (`kicks`: true = goal)
// Badges on places (`bubbles`, a number each) and wilds that stay (`stuck`) belong to a spin.
import { PAY, WILD, SCATTER, countSpecial, draw, fresh, freeCount, lineWins, spinFrame, sum, winsOf } from './models.js';

const key = (c, r) => `${c}-${r}`;
const cellsWith = (grid, ok) => grid.flatMap((col, c) => col.flatMap((s, r) => (ok(s, c, r) ? [[c, r]] : [])));
const weighted = (table, rng) => { const total = table.reduce((a, [, w]) => a + w, 0); let r = (rng(1_000_000) / 1_000_000) * total; for (const [v, w] of table) { r -= w; if (r < 0) return v; } return table[0][0]; };
const some = (list, n, rng) => { const l = [...list]; return Array.from({ length: Math.min(n, l.length) }, () => l.splice(rng(l.length), 1)[0]); };
const change = (grid, cells, to) => { const set = new Set(cells.map(([c, r]) => key(c, r))); return grid.map((col, c) => col.map((s, r) => (set.has(key(c, r)) ? to : s))); };
const quiet = (grid, free) => ({ kind: 'spin', grid, wins: [], win: 0, mult: 1, specials: countSpecial(grid), ...(free ? { free } : {}) }); // the prize comes with the next frame
const morph = (g, grid, cells, opt) => ({ ...spinFrame(g, grid, opt), kind: 'morph', cells });
/** The base spin and its free spins; `one(free, state)` gives the frames of one spin. */
const round = (g, rng, one) => {
  const state = {}; const frames = one(null, state); const n = freeCount(g, frames[0].specials);
  for (let i = 1; i <= n; i += 1) frames.push(...one({ n: i, of: n }, state));
  return { frames, freeSpins: n };
};
const low = (rng) => PAY[weighted([[0, 30], [1, 24], [2, 18], [3, 12], [4, 8], [5, 5], [6, 3]], rng)];

// The book: the free spins choose one symbol, and it opens over every reel on which it lands.
export const bookRound = (g, rng) => round(g, rng, (free, state) => {
  const grid = fresh(g, rng); if (!free) return [spinFrame(g, grid)];
  state.special ??= PAY[1 + rng(6)]; const s = state.special; const reels = grid.flatMap((col, c) => (col.includes(s) ? [c] : []));
  if (reels.length < 2) return [{ ...spinFrame(g, grid, { free }), chosen: s }];
  const cells = cellsWith(grid, (x, c) => reels.includes(c) && x !== s); return [{ ...quiet(grid, free), chosen: s }, { ...morph(g, change(grid, cells, s), cells, { free }), chosen: s }];
});

// Lock and spin: what wins stays, everything else turns again, as long as the prize grows. The last board is paid.
export const lockRound = (g, rng) => round(g, rng, (free) => {
  let f = spinFrame(g, fresh(g, rng), { free, mult: free ? g.freeMult ?? 1 : 1 }); const out = [f];
  while (f.win > 0 && out.length < 8) {
    const stay = new Set(f.wins.flatMap((w) => w.cells.map(([c, r]) => key(c, r)))); const grid = f.grid.map((col, c) => col.map((s, r) => (stay.has(key(c, r)) ? s : draw(g, c, rng, true))));
    const next = { ...spinFrame(g, grid, { free, mult: f.mult }), kind: 'lock', specials: 0, keep: [...stay].map((k) => k.split('-').map(Number)) }; const grew = next.win > f.win + 1e-9; f.win = 0; out.push(next); f = next; if (!grew) break;
  }
  return out;
});

// Shots: when nothing pays, some symbols may be hit and turn wild (or, with `same`, into one and the same symbol).
export const shotsRound = (g, rng) => round(g, rng, (free) => {
  const grid = fresh(g, rng); const mult = free ? g.freeMult ?? 1 : 1; const f = spinFrame(g, grid, { free, mult }); if (f.win > 0 || rng(1000) >= (free ? g.shotFree : g.shot)) return [f];
  const cells = some(cellsWith(grid, (s, c) => PAY.includes(s) && (g.same || c > 0)), g.hits[0] + rng(g.hits[1] - g.hits[0] + 1), rng);
  return [f, { ...morph(g, change(grid, cells, g.same ? low(rng) : WILD), cells, { free, mult }), specials: 0 }];
});

// Linked reels: two or more neighbours show exactly the same; with `mirror` the right half is the picture of the left one.
export const linkedRound = (g, rng) => round(g, rng, (free) => {
  let grid = fresh(g, rng); const last = g.reels - 1; let linked = [];
  if (g.mirror) { if (free || rng(1000) < g.link) { grid = grid.map((col, c) => (c > last / 2 ? [...grid[last - c]] : col)); linked = grid.map((_, c) => c); } }
  else { const n = weighted(free ? g.linksFree : g.links, rng); const at = rng(g.reels - n + 1); linked = Array.from({ length: n }, (_, i) => at + i); grid = grid.map((col, c) => (linked.includes(c) ? [...grid[at]] : col)); }
  return [{ ...spinFrame(g, grid, { free }), ...(linked.length ? { linked } : {}) }];
});

// Split: a cut goes through some symbols, and each of them counts as two. (Ways: more symbols on a reel, more ways.)
export const splitRound = (g, rng) => round(g, rng, (free) => {
  const grid = fresh(g, rng); if (!free && rng(1000) >= g.cut) return [spinFrame(g, grid)];
  const bubbles = some(cellsWith(grid, (s) => s !== SCATTER), 1 + rng(free ? 5 : 3), rng).map(([c, r]) => ({ c, r, x: 2 })); const two = new Set(bubbles.map((b) => key(b.c, b.r)));
  const f = spinFrame(g, grid, { free }); f.wins = f.wins.map((w) => { let ways = 1; for (let c = 0; c < w.count; c += 1) ways *= w.cells.filter((x) => x[0] === c).reduce((a, [, r]) => a + (two.has(key(c, r)) ? 2 : 1), 0); return { ...w, ways, pay: (w.pay / w.ways) * ways }; }); f.win = sum(f.wins); f.bubbles = bubbles; return [f];
});

// Two reels change places after the stop, and the board is paid once more.
export const swapRound = (g, rng) => round(g, rng, (free) => {
  let grid = fresh(g, rng); const out = [spinFrame(g, grid, { free })]; const n = free ? 2 : rng(1000) < g.swap ? 1 : 0;
  for (let i = 0; i < n; i += 1) { const a = 1 + rng(g.reels - 2); const b = a + 1 + rng(g.reels - 1 - a); const was = grid; grid = was.map((col, c) => (c === a ? was[b] : c === b ? was[a] : col)); out.push({ ...spinFrame(g, grid, { free }), kind: 'swap', reels: [a, b], specials: 0 }); }
  return out;
});

// The wilds of the free spins stay until the last one.
export const stickyRound = (g, rng) => round(g, rng, (free, state) => {
  const grid = fresh(g, rng); if (!free) return [spinFrame(g, grid)]; state.stuck ??= [];
  const f = spinFrame(g, change(grid, state.stuck, WILD), { free }); f.stuck = state.stuck; state.stuck = cellsWith(f.grid, (s) => s === WILD); return [f];
});

// The smallest symbols leave: every winning free spin takes one kind away for the rest of the round.
export const purgeRound = (g, rng) => round(g, rng, (free, state) => {
  state.out ??= 0; const grid = fresh(g, rng).map((col) => col.map((s) => { const i = PAY.indexOf(s); return free && i >= 0 && i < state.out ? PAY[state.out + rng(7 - state.out)] : s; }));
  const f = spinFrame(g, grid, { free }); if (free) { f.out = state.out; if (f.win > 0 && state.out < 4) state.out += 1; } return [f];
});

// Nudge: when nothing pays, a reel may slip down by one place, once or twice.
export const nudgeRound = (g, rng) => round(g, rng, (free) => {
  let grid = fresh(g, rng); const mult = free ? g.freeMult ?? 1 : 1; const out = [spinFrame(g, grid, { free, mult })]; const rows = g.shape[0];
  for (let i = 0; i < 2 && !out[out.length - 1].win && rng(1000) < (free ? g.nudgeFree : g.nudge); i += 1) {
    const good = grid.map((_, c) => c).filter((c) => PAY.some((s) => lineWins(g, grid.map((col, k) => (k === c ? [s, ...col.slice(0, -1)] : col))).length)); const c = good.length ? good[rng(good.length)] : rng(g.reels);
    out[out.length - 1].gone = [[c, rows - 1]]; grid = grid.map((col, k) => (k === c ? [draw(g, c, rng, true), ...col.slice(0, -1)] : col)); out.push({ ...spinFrame(g, grid, { free, mult }), kind: 'fall', specials: 0, drop: grid.map((_, k) => (k === c ? 1 : 0)) });
  }
  return out;
});

// Lines, and the big wheel: three special symbols turn it once, every one more once again.
export function wheelsRound(g, rng) {
  const frames = [spinFrame(g, fresh(g, rng))]; for (let i = 2; i < Math.min(5, frames[0].specials); i += 1) { const index = rng(g.wheel.length); frames.push({ kind: 'wheel', index, segments: g.wheel, win: g.wheel[index] }); }
  return { frames, freeSpins: 0 };
}

// Cash symbols carry an amount. They are paid when the collector (the wild, only on the last reel) stands on the board.
export function cashRound(g, rng) {
  const one = (free) => {
    const grid = fresh(g, rng); const coins = cellsWith(grid, (s) => s === SCATTER).map(([c, r]) => ({ c, r, value: weighted(g.cash, rng) })); const f = { ...spinFrame(g, grid, { free }), coins }; const who = cellsWith(grid, (s) => s === WILD);
    if (!who.length || !coins.length) return [f];
    return [f, { kind: 'cash', to: who[0], cells: coins.map((x) => [x.c, x.r]), win: coins.reduce((a, x) => a + x.value, 0) * who.length, ...(free ? { free } : {}) }];
  };
  const frames = one(null); const n = frames.length > 1 && frames[1].cells.length >= g.need ? g.bonusSpins : 0;
  for (let i = 1; i <= n; i += 1) frames.push(...one({ n: i, of: n }));
  return { frames, freeSpins: n };
}

// Mystery: covered places land together, and they all open as the same symbol.
export const HIDDEN = 'Q';
export const mysteryRound = (g, rng) => round(g, rng, (free) => {
  const grid = fresh(g, rng); if (!free && rng(1000) >= g.veil) return [spinFrame(g, grid)];
  const reels = some(grid.map((_, c) => c), free ? 3 + rng(2) : 2 + rng(3), rng); const cells = reels.flatMap((c) => { const h = grid[c].length; const from = rng(h); return Array.from({ length: h }, (_, r) => [c, r]).filter(([, r]) => r >= from && grid[c][r] !== SCATTER); });
  if (!cells.length) return [spinFrame(g, grid, { free })]; return [quiet(change(grid, cells, HIDDEN), free), { ...morph(g, change(grid, cells, low(rng)), cells, { free }), specials: 0 }];
});

// Places that remember: in the free spins every winning place gets a multiplier, and it grows with every win there.
export const spotsRound = (g, rng) => round(g, rng, (free, state) => {
  const f = spinFrame(g, fresh(g, rng), { free }); if (!free) return [f]; state.at ??= new Map();
  f.bubbles = [...state.at].map(([k, x]) => { const [c, r] = k.split('-').map(Number); return { c, r, x }; }); f.still = true;
  f.wins = f.wins.map((w) => { const m = w.cells.reduce((a, [c, r]) => a + (state.at.get(key(c, r)) ?? 0), 0); return m > 1 ? { ...w, pay: w.pay * m, times: m } : w; }); f.win = sum(f.wins);
  new Set(f.wins.flatMap((w) => w.cells.map(([c, r]) => key(c, r)))).forEach((k) => state.at.set(k, Math.min(g.top, (state.at.get(k) ?? 1) + 1))); return [f];
});

// Every wild carries a number; a win is multiplied by the wilds in it.
export const multiwildRound = (g, rng) => round(g, rng, (free) => {
  const grid = fresh(g, rng); const bubbles = cellsWith(grid, (s) => s === WILD).map(([c, r]) => ({ c, r, x: weighted(free ? g.timesFree : g.times, rng) })); const of = new Map(bubbles.map((b) => [key(b.c, b.r), b.x])); const f = spinFrame(g, grid, { free });
  f.wins = f.wins.map((w) => ({ ...w, pay: w.pay * w.cells.reduce((a, [c, r]) => a * (of.get(key(c, r)) ?? 1), 1) })); f.win = sum(f.wins); if (bubbles.length) f.bubbles = bubbles; return [f];
});

// Three or more side by side pay anywhere on a line, not only from the left.
export function anywhereWins(g, grid) {
  const wins = [];
  g.paylines.forEach((line, idx) => {
    const syms = line.map((row, c) => grid[c][row]); let best = null;
    for (const s of PAY) for (let a = 0; a < syms.length - 2; a += 1) { let n = 0; let real = false; while (a + n < syms.length && (syms[a + n] === s || syms[a + n] === WILD)) { real ||= syms[a + n] === s; n += 1; } const pay = real && n >= 3 ? g.paytable[s][n] : 0; if (pay && (!best || pay > best.p)) best = { p: pay, s, a, n }; }
    if (best) wins.push({ symbol: best.s, count: best.n, line: idx, pay: best.p / g.lines, cells: Array.from({ length: best.n }, (_, i) => [best.a + i, line[best.a + i]]) });
  });
  return wins;
}
export const anywhereRound = (g, rng) => round(g, rng, (free) => { const grid = fresh(g, rng); const wins = anywhereWins(g, grid); const mult = free ? g.freeMult ?? 1 : 1; return [{ kind: 'spin', grid, wins, win: sum(wins) * mult, mult, specials: countSpecial(grid), ...(free ? { free } : {}) }]; });

// The joker mixes the whole board when nothing pays.
export const shuffleRound = (g, rng) => round(g, rng, (free) => {
  let grid = fresh(g, rng); const mult = free ? g.freeMult ?? 1 : 1; const out = [spinFrame(g, grid, { free, mult })];
  for (let i = 0; i < (free ? 2 : 1) && !out[out.length - 1].win && rng(1000) < (free ? 1000 : g.mix); i += 1) {
    const all = some(grid.flat(), 99, rng); const next = grid.map((col) => col.map(() => all.pop()));
    next[0].forEach((s, r) => { if (s !== WILD) return; const c = 1 + rng(g.reels - 1); const k = next[c].findIndex((x) => x !== WILD); if (k >= 0) { next[0][r] = next[c][k]; next[c][k] = WILD; } }); // no wild on the first reel
    const cells = cellsWith(next, (x, c, r) => x !== grid[c][r]); if (!cells.length) break; grid = next; out.push({ ...morph(g, grid, cells, { free, mult }), specials: 0 });
  }
  return out;
});

// The stampede: one animal runs over whole reels.
export const stampedeRound = (g, rng) => round(g, rng, (free) => {
  const grid = fresh(g, rng); if (!free && rng(1000) >= g.run) return [spinFrame(g, grid)];
  const s = PAY[3 + weighted([[0, 40], [1, 30], [2, 20], [3, 10]], rng)]; const reels = some(grid.map((_, c) => c), 2 + rng(g.reels > 5 ? 3 : 2), rng).sort((a, b) => a - b); const cells = cellsWith(grid, (x, c) => reels.includes(c) && x !== s && x !== SCATTER);
  return [quiet(grid, free), { ...morph(g, change(grid, cells, s), cells, { free }), specials: 0 }];
});

// Three balls give five penalty kicks, every one more another kick. A goal pays, and every goal in a row pays more.
export function kicksRound(g, rng) {
  const frames = [spinFrame(g, fresh(g, rng))];
  if (frames[0].specials >= 3) { const kicks = Array.from({ length: frames[0].specials + 2 }, () => rng(1000) < g.goal); let row = 0; const pays = kicks.map((ok) => { row = ok ? row + 1 : 0; return ok ? g.prizes[Math.min(row, g.prizes.length) - 1] : 0; }); frames.push({ kind: 'kicks', kicks, prizes: pays, win: pays.reduce((a, b) => a + b, 0) }); }
  return { frames, freeSpins: 0 };
}

// Full speed: every win gives another spin at once and a higher multiplier, until nothing pays. Three flags start at a higher gear.
export function comboRound(g, rng) {
  const drive = (from) => { const out = []; let m = from; for (;;) { const f = spinFrame(g, fresh(g, rng, out.length > 0 || from > 1), { mult: g.gears[m] }); f.gear = m; out.push(f); if (!f.win || out.length > 14) break; m = Math.min(g.gears.length - 1, m + 1); } return out; };
  const frames = drive(0); if (frames[0].specials >= 3) { const l = drive(2); l[0].flag = true; frames.push(...l); }
  return { frames, freeSpins: 0 };
}

// Four legends: any of them may appear and help. 0 = wilds, 1 = a wild reel, 2 = the small symbols become great, 3 = the prize times 2 to 5.
export const heroesRound = (g, rng) => round(g, rng, (free) => {
  const grid = fresh(g, rng); if (!free && rng(1000) >= g.help) return [spinFrame(g, grid)]; const hero = rng(4); const at = (cells, to, mult = 1) => [quiet(grid, free), { ...morph(g, cells.length ? change(grid, cells, to) : grid, cells, { free, mult }), specials: 0, hero }];
  if (hero === 0) return at(some(cellsWith(grid, (s, c) => c > 0 && PAY.includes(s)), 2 + rng(3), rng), WILD);
  if (hero === 1) { const c = 1 + rng(g.reels - 1); return at(cellsWith(grid, (s, x) => x === c && s !== SCATTER && s !== WILD), WILD); }
  if (hero === 2) { const small = PAY.slice(0, 3); return at(cellsWith(grid, (s) => small.includes(s)), PAY[3 + rng(3)]); }
  return at([], WILD, 2 + rng(4));
});
