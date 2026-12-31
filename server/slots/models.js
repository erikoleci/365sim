// The slots that are not "reels with lines": fifty ways to play, the later ones in ./models2.js and ./models3.js (list: ./modelGames.js).
// Pure: randomness is injected (`rng(n)` -> integer in [0, n)). A round is a list of FRAMES in the order they are played; every
// frame has a `win`, and together they are the round's total. All amounts are multiples of the TOTAL stake.
//   kind 'spin'   new symbols on every reel          kind 'fall'   the winners went away, the rest fell, new ones dropped in
//   kind 'walk'   respin, the wilds moved one reel to the left     kind 'hold'  coins stay, the other places turn again
//   kind 'wheel'  the multiplier wheel               kind 'pick'   hidden prizes: `prizes` in the order they are opened
import { smoothLines, PAYLINES, WILD, SCATTER } from './engine.js';
import * as more from './models2.js';
import * as third from './models3.js';

export const PAY = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'];
export const COIN = SCATTER; // the special symbol of the coin games is a coin with a price
export { WILD, SCATTER };
export const GUARD = 60; // no chain of falls / respins is ever longer

const pickWeighted = (table, rng) => { // table: [[value, weight], ...]
  const total = table.reduce((a, [, w]) => a + w, 0);
  let r = (rng(1_000_000) / 1_000_000) * total;
  for (const [v, w] of table) { r -= w; if (r < 0) return v; }
  return table[0][0];
};
// One symbol for reel `c`. The wild never lands where the game does not allow it (`wildReels`).
export const draw = (g, c, rng, noSpecial) => {
  const w = g.weights;
  const table = PAY.map((s, i) => [s, w[i]]);
  if (g.wild && (!g.wildReels || g.wildReels.includes(c))) table.push([WILD, g.wild]);
  if (g.special && !noSpecial && (!g.specialReels || g.specialReels.includes(c))) table.push([SCATTER, g.special]);
  return pickWeighted(table, rng);
};
const heights = (g, rng) => (g.shape ? g.shape : Array.from({ length: g.reels }, () => 2 + rng(5))); // no shape = 2 to 6 rows, new every spin
export const fresh = (g, rng, noSpecial) => heights(g, rng).map((h, c) => Array.from({ length: h }, () => draw(g, c, rng, noSpecial)));
export const countSpecial = (grid) => grid.reduce((n, col) => n + col.filter((s) => s === SCATTER).length, 0);
export const sum = (l) => l.reduce((a, w) => a + w.pay, 0);
export const freeCount = (g, n) => g.freeSpins?.[Math.min(n, 5)] ?? 0;

// ---- what pays ------------------------------------------------------------------------------------------------
/** Groups of 5+ equal symbols that touch by a side; a wild belongs to every group it touches (not in the bomb games, where it is a bomb). */
export function clusterWins(g, grid) {
  const wins = [];
  const done = new Set();
  grid.forEach((col, c) => col.forEach((s, r) => {
    if (s === WILD || s === SCATTER || done.has(`${c}-${r}`)) return;
    const cells = []; const seen = new Set([`${c}-${r}`]); const todo = [[c, r]];
    while (todo.length) {
      const [x, y] = todo.pop(); cells.push([x, y]); if (grid[x][y] === s) done.add(`${x}-${y}`);
      for (const [a, b] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        const k = `${a}-${b}`; const t = grid[a]?.[b];
        if (t !== undefined && !seen.has(k) && (t === s || (t === WILD && g.model !== 'blast'))) { seen.add(k); todo.push([a, b]); }
      }
    }
    if (cells.length >= (g.tiers ?? TIERS)[0]) wins.push({ symbol: s, count: cells.length, pay: g.paytable[s][tierOf(cells.length, g.tiers)], cells });
  }));
  return wins;
}
export const TIERS = [5, 7, 9, 12, 16];
const tierOf = (n, tiers = TIERS) => { let t = tiers[0]; for (const x of tiers) if (n >= x) t = x; return t; };

/** Equal symbols on neighbouring reels from the left, any row: every combination pays. */
export function waysWins(g, grid) {
  const wins = [];
  for (const s of PAY) {
    let ways = 1; let n = 0; const cells = [];
    for (const [c, col] of grid.entries()) {
      const rows = col.flatMap((t, r) => (t === s || t === WILD ? [r] : []));
      if (!rows.length) break;
      ways *= rows.length; n += 1; rows.forEach((r) => cells.push([c, r]));
    }
    // the wild is never on the first reel, so a win always has a real symbol in it
    if (n >= 3 && g.paytable[s][n]) wins.push({ symbol: s, count: n, ways, pay: g.paytable[s][n] * ways, cells });
  }
  return wins;
}

/** Pay lines, from the left; with `bothWays` also from the right (a full line pays once). */
export function lineWins(g, grid) {
  const wins = [];
  g.paylines.forEach((line, idx) => {
    const syms = line.map((row, c) => grid[c][row]);
    const from = (list, dir) => {
      const base = list.find((s) => s !== WILD);
      if (!base || base === SCATTER) return;
      let n = 0; for (const s of list) { if (s === base || s === WILD) n += 1; else break; }
      const pay = g.paytable[base][n];
      if (n < 3 || !pay || (dir < 0 && n === list.length)) return;
      wins.push({ symbol: base, count: n, line: idx, pay: pay / g.lines, cells: Array.from({ length: n }, (_, i) => { const c = dir > 0 ? i : list.length - 1 - i; return [c, line[c]]; }) });
    };
    from(syms, 1); if (g.bothWays) from([...syms].reverse(), -1);
  });
  return wins;
}
export const winsOf = (g, grid) => (g.pays === 'cluster' ? clusterWins : g.pays === 'ways' ? waysWins : lineWins)(g, grid);

export const spinFrame = (g, grid, { mult = 1, free, ...more } = {}) => {
  const wins = winsOf(g, grid); const wm = g.wildDouble && free ? wins.map((w) => (w.cells.some(([c, r]) => grid[c][r] === WILD) ? { ...w, pay: w.pay * 2 } : w)) : wins;
  return { kind: 'spin', grid, wins: wm, win: sum(wm) * mult, mult, specials: countSpecial(grid), ...(free ? { free } : {}), ...more };
};

// ---- the ten models: each returns the frames of one round -------------------------------------------------------
// 1. Groups that fall. Every fall of a free spin raises the multiplier, which stays until the round ends.
export function falling(g, rng, free, start) {
  let grid = fresh(g, rng); let mult = start; const out = [spinFrame(g, grid, { mult, free })];
  while (out[out.length - 1].wins.length && out.length < GUARD) {
    const gone = new Set(out[out.length - 1].wins.flatMap((w) => w.cells.map(([c, r]) => `${c}-${r}`)));
    if (free || g.baseRise) mult += 1;
    const drop = grid.map((col, c) => col.filter((_, r) => gone.has(`${c}-${r}`)).length);
    grid = grid.map((col, c) => [...Array.from({ length: drop[c] }, () => draw(g, c, rng)), ...col.filter((_, r) => !gone.has(`${c}-${r}`))]);
    out.push({ ...spinFrame(g, grid, { mult, free }), kind: 'fall', drop });
  }
  return { frames: out, mult };
}
function clusterRound(g, rng) {
  const base = falling(g, rng, null, 1); const frames = base.frames;
  const n = freeCount(g, Math.max(...frames.map((f) => f.specials)));
  let mult = 1;
  for (let i = 1; i <= n; i += 1) { const s = falling(g, rng, { n: i, of: n }, mult); mult = s.mult; frames.push(...s.frames); }
  return { frames, freeSpins: n };
}

// 2, 3, 5, 8. One spin, and free spins from three special symbols. What the free spins do differs per game:
//   freeMult    every prize times this            wildDouble  a win with a wild in it pays double
//   freeRise    the multiplier grows by one after every winning free spin       freeWildReel  this reel is all wild
function simpleRound(g, rng) {
  const one = (free, mult) => {
    let grid = fresh(g, rng);
    if (g.wildExpand) grid = grid.map((col) => (col.includes(WILD) ? col.map(() => WILD) : col));
    if (free && g.freeWildReel !== undefined) grid = grid.map((col, c) => (c === g.freeWildReel ? col.map(() => WILD) : col));
    return spinFrame(g, grid, { mult, free });
  };
  const frames = [one(null, 1)]; const n = freeCount(g, frames[0].specials);
  let mult = g.freeMult ?? 1;
  for (let i = 1; i <= n; i += 1) { const f = one({ n: i, of: n }, mult); frames.push(f); if (g.freeRise && f.win > 0) mult += 1; }
  return { frames, freeSpins: n };
}

// 4. Coins with prices: six or more stay, three respins fill the board (a new coin gives the three back). Four coins are jackpots.
export const HOLD_LIVES = 3;
export const HOLD_FROM = 6;
const coinOf = (g, rng) => { const v = pickWeighted(g.coins, rng); return typeof v === 'string' ? { value: g.jackpots[v], jackpot: v } : { value: v }; };
function coinRound(g, rng) {
  const grid = fresh(g, rng); const cells = [];
  grid.forEach((col, c) => col.forEach((s, r) => { if (s === COIN) cells.push({ c, r, ...coinOf(g, rng) }); }));
  const frames = [{ ...spinFrame(g, grid), coins: [...cells] }];
  if (cells.length < HOLD_FROM) return { frames, freeSpins: 0 };
  let lives = HOLD_LIVES; const all = g.shape.reduce((a, b) => a + b, 0);
  const has = new Set(cells.map((x) => `${x.c}-${x.r}`));
  while (lives > 0 && has.size < all) {
    const landed = [];
    g.shape.forEach((h, c) => { for (let r = 0; r < h; r += 1) if (!has.has(`${c}-${r}`) && rng(1000) < g.respinCoin) { const x = { c, r, ...coinOf(g, rng) }; landed.push(x); has.add(`${c}-${r}`); } });
    lives = landed.length ? HOLD_LIVES : lives - 1; cells.push(...landed);
    frames.push({ kind: 'hold', coins: landed, lives, win: 0 });
  }
  const full = has.size === all; const last = frames[frames.length - 1];
  last.win = cells.reduce((a, x) => a + x.value, 0) + (full ? g.jackpots.GRAND : 0); last.end = true; if (full) last.grand = g.jackpots.GRAND;
  return { frames, freeSpins: 0 };
}

// 6. One line, and the special symbol on the last reel turns the wheel.
function wheelRound(g, rng) {
  const grid = fresh(g, rng); const frames = [spinFrame(g, grid)];
  if (grid[g.reels - 1][0] === SCATTER) { const index = rng(g.wheel.length); frames.push({ kind: 'wheel', index, segments: g.wheel, win: g.wheel[index] }); }
  return { frames, freeSpins: 0 };
}

// 7. A wild stays, walks one reel to the left and gives a respin, until it has left the screen. New wilds walk along.
function walkRound(g, rng) {
  const chain = (free, mult) => {
    let grid = fresh(g, rng); const out = [spinFrame(g, grid, { mult, free })];
    while (grid.some((col) => col.includes(WILD)) && out.length < 12) {
      const next = fresh(g, rng, true); const moved = [];
      grid.forEach((col, c) => col.forEach((s, r) => { if (s === WILD && c > 0) { next[c - 1][r] = WILD; moved.push([c, r]); } }));
      if (!moved.length) break;
      grid = next; out.push({ ...spinFrame(g, grid, { mult, free }), kind: 'walk', moved });
    }
    return out;
  };
  const frames = chain(null, 1); const n = freeCount(g, frames[0].specials);
  for (let i = 1; i <= n; i += 1) frames.push(...chain({ n: i, of: n }, g.freeMult ?? 1));
  return { frames, freeSpins: n };
}

// 9. In the free spins the special symbols are collected: every `need` of them turn the lowest symbol into the best one, + 1 spin.
function collectRound(g, rng) {
  const frames = [spinFrame(g, fresh(g, rng))]; let n = freeCount(g, frames[0].specials); if (!n) return { frames, freeSpins: 0 };
  let got = 0; let level = 0;
  for (let i = 1; i <= n; i += 1) {
    const grid = fresh(g, rng).map((col) => col.map((s) => (PAY.indexOf(s) >= 0 && PAY.indexOf(s) < level ? 'S7' : s)));
    const f = spinFrame(g, grid, { free: { n: i, of: n } });
    got += f.specials;
    const to = Math.min(g.maxLevel, Math.floor(got / g.need));
    if (to > level) { n += to - level; f.levelUp = true; level = to; }
    f.meter = { got: level >= g.maxLevel ? g.need : got % g.need, need: g.need, level };
    frames.push(f);
  }
  return { frames, freeSpins: n };
}

// 10. Three special symbols open a scene with 12 hidden prizes, three of them are the player's. Which place he touches does not
// matter for the chances: the prizes are shuffled here, so every untouched place is worth the same on average.
export const PICKS = 3;
function pickRound(g, rng) {
  const frames = [spinFrame(g, fresh(g, rng))];
  if (frames[0].specials >= 3) {
    const prizes = [...g.prizes];
    for (let i = prizes.length - 1; i > 0; i -= 1) { const j = rng(i + 1); [prizes[i], prizes[j]] = [prizes[j], prizes[i]]; }
    const more = frames[0].specials - 2; // 4 symbols double, 5 triple the prizes
    const list = prizes.map((p) => p * more);
    frames.push({ kind: 'pick', prizes: list, picks: PICKS, win: list.slice(0, PICKS).reduce((a, b) => a + b, 0) });
  }
  return { frames, freeSpins: 0 };
}

// 11. Falling groups with a bomb (WILD) and a colour ball (SCATTER). A bomb beside a group that pays clears the 3 x 3 places around it, a
// ball takes every piece of the most common colour, and those are paid as a group. Every fall raises the multiplier (up to `maxMult`).
function blastRound(g, rng) {
  let grid = fresh(g, rng); const frames = []; let mult = 1; let drop = null;
  for (;;) {
    const f = { ...spinFrame(g, grid, { mult }), ...(drop ? { kind: 'fall', drop } : {}) }; frames.push(f);
    if (!f.wins.length || frames.length >= GUARD) break;
    const gone = new Set(f.wins.flatMap((w) => w.cells.map(([c, r]) => `${c}-${r}`))); const blasts = []; let ball = false;
    const beside = (c, r) => [[c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]].some(([a, b]) => gone.has(`${a}-${b}`));
    for (let again = true; again;) {
      again = false;
      grid.forEach((col, c) => col.forEach((s, r) => {
        const k = `${c}-${r}`; const lit = blasts.some(([a, b]) => a === c && b === r);
        if (s === WILD && !lit && (gone.has(k) || beside(c, r))) { blasts.push([c, r]); again = true; for (let a = c - 1; a <= c + 1; a += 1) for (let b = r - 1; b <= r + 1; b += 1) if (grid[a]?.[b] !== undefined && grid[a][b] !== SCATTER) gone.add(`${a}-${b}`); }
        if (s === SCATTER && !ball && beside(c, r)) {
          ball = true; again = true; gone.add(k);
          const left = PAY.map((p) => [p, grid.flatMap((cl, a) => cl.flatMap((x, b) => (x === p && !gone.has(`${a}-${b}`) ? [[a, b]] : [])))]).sort((x, y) => y[1].length - x[1].length)[0];
          if (left[1].length >= TIERS[0]) { const w = { symbol: left[0], count: left[1].length, pay: g.paytable[left[0]][tierOf(left[1].length)], cells: left[1], ball: [c, r] }; f.wins = [...f.wins, w]; f.win += w.pay * mult; left[1].forEach(([a, b]) => gone.add(`${a}-${b}`)); }
        }
      }));
    }
    f.gone = [...gone].map((k) => k.split('-').map(Number)); if (blasts.length) f.blasts = blasts;
    drop = grid.map((col, c) => col.filter((_, r) => gone.has(`${c}-${r}`)).length);
    grid = grid.map((col, c) => [...Array.from({ length: drop[c] }, () => draw(g, c, rng)), ...col.filter((_, r) => !gone.has(`${c}-${r}`))]);
    mult = Math.min(g.maxMult, mult + 1);
  }
  return { frames, freeSpins: 0 };
}

const PLAY = { cluster: clusterRound, ways: simpleRound, diamond: simpleRound, coins: coinRound, shifting: simpleRound, wheel: wheelRound, walking: walkRound, both: simpleRound, collect: collectRound, pick: pickRound, blast: blastRound,
  heads: more.headsRound, flight: more.flightRound, bubbles: more.bubblesRound, castle: more.castleRound, hole: more.holeRound, forge: more.forgeRound, ages: more.agesRound, glass: more.glassRound,
  twin: more.twinRound, monster: more.monsterRound, map: more.mapRound, magnet: more.magnetRound, sky: more.skyRound, storm: more.stormRound, empire: more.empireRound, giant: more.giantRound, rings: more.ringsRound, mega: more.megaRound, tower: more.towerRound,
  book: third.bookRound, lock: third.lockRound, shots: third.shotsRound, linked: third.linkedRound, split: third.splitRound, swap: third.swapRound, sticky: third.stickyRound, purge: third.purgeRound, nudge: third.nudgeRound, wheels: third.wheelsRound,
  cash: third.cashRound, mystery: third.mysteryRound, spots: third.spotsRound, multiwild: third.multiwildRound, anywhere: third.anywhereRound, shuffle: third.shuffleRound, stampede: third.stampedeRound, kicks: third.kicksRound, combo: third.comboRound, heroes: third.heroesRound };
export const MODELS = Object.keys(PLAY);

/** One round: { frames, freeSpins, totalMultiplier }. */
export function playModelRound(g, rng) {
  const r = PLAY[g.model](g, rng);
  return { ...r, totalMultiplier: r.frames.reduce((a, f) => a + f.win, 0) };
}

/** Every amount inside a frame times `k` (stake and profile factor), rounded to cents. */
export function scaleFrame(f, k) {
  const r2 = (n) => Math.round(n * k * 100) / 100;
  return {
    ...f, win: r2(f.win),
    ...(f.wins ? { wins: f.wins.map((w) => ({ ...w, pay: r2(w.pay * (f.mult ?? 1)) })) } : {}),
    ...(f.coins ? { coins: f.coins.map((x) => ({ ...x, value: r2(x.value) })) } : {}),
    ...(f.grand ? { grand: r2(f.grand) } : {}), ...(f.segments ? { segments: f.segments.map(r2) } : {}), ...(f.prizes ? { prizes: f.prizes.map(r2) } : {}), ...(f.path ? { path: f.path.map(r2) } : {}),
  };
}
export { smoothLines, PAYLINES };
