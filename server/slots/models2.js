// Fifteen more ways to play (the games 88-102 of ./modelGames.js), on the same terms as ./models.js: pure, randomness injected, a round
// is a list of frames whose `win`s add up to the prize. Frames that are new here:
//   kind 'morph'  symbols change where they stand (`cells`), then the board is paid     kind 'step'  one move on the treasure map
//   kind 'prize'  the prize for a beaten monster
import { PAY, WILD, SCATTER, countSpecial, draw, falling, fresh, freeCount, lineWins, spinFrame, sum, winsOf, GUARD } from './models.js';

const key = (c, r) => `${c}-${r}`;
const weighted = (table, rng) => { const total = table.reduce((a, [, w]) => a + w, 0); let r = (rng(1_000_000) / 1_000_000) * total; for (const [v, w] of table) { r -= w; if (r < 0) return v; } return table[0][0]; };
/** Takes the cells of `gone` away: what is above falls down, new symbols come in from the top. */
const refill = (g, rng, grid, gone) => {
  const drop = grid.map((col, c) => col.filter((_, r) => gone.has(key(c, r))).length);
  return { drop, grid: grid.map((col, c) => [...Array.from({ length: drop[c] }, () => draw(g, c, rng)), ...col.filter((_, r) => !gone.has(key(c, r)))]) };
};
const cellsWith = (grid, ok) => grid.flatMap((col, c) => col.flatMap((s, r) => (ok(s, c, r) ? [[c, r]] : [])));
const winCells = (f) => new Set(f.wins.flatMap((w) => w.cells.map(([c, r]) => key(c, r))));

// 88. Seven heads. Every group that pays and every ring of heads on the board cuts one head; the seventh opens the free spins.
export function headsRound(g, rng) {
  const base = falling(g, rng, null, 1); let cut = 0;
  for (const f of base.frames) { cut += f.wins.length; f.meter = { got: Math.min(g.need, cut + f.specials), need: g.need, level: 0 }; }
  const frames = base.frames; const n = frames[frames.length - 1].meter.got >= g.need ? g.bonusSpins : 0; let mult = g.freeMult;
  for (let i = 1; i <= n; i += 1) { const s = falling(g, rng, { n: i, of: n }, mult); mult = s.mult; frames.push(...s.frames); }
  return { frames, freeSpins: n };
}

// 89. The fairy flies over the reels and leaves wilds behind her: sometimes in a normal spin, always in a free spin.
export function flightRound(g, rng) {
  const one = (free) => {
    const grid = fresh(g, rng); if (!free && rng(1000) >= g.flight) return [spinFrame(g, grid, { free })];
    const places = cellsWith(grid, (s, c) => c > 0 && s !== SCATTER && s !== WILD); const cells = [];
    for (let k = 2 + rng(3); k > 0 && places.length; k -= 1) cells.push(places.splice(rng(places.length), 1)[0]);
    const set = new Set(cells.map(([c, r]) => key(c, r))); const after = grid.map((col, c) => col.map((s, r) => (set.has(key(c, r)) ? WILD : s)));
    return [{ ...spinFrame(g, grid, { free }), wins: [], win: 0 }, { ...spinFrame(g, after, { free }), kind: 'morph', cells: cells.sort((a, b) => a[0] - b[0]) }];
  };
  const frames = one(null); const n = freeCount(g, frames[0].specials);
  for (let i = 1; i <= n; i += 1) frames.push(...one({ n: i, of: n }));
  return { frames, freeSpins: n };
}

// 90. Bubbles rise from the bottom of the spring, each with a multiplier; together they multiply the prize of the spin.
export function bubblesRound(g, rng) {
  const one = (free) => {
    const grid = fresh(g, rng); const count = free ? 1 + rng(3) : rng(1000) < g.bubble ? 1 : 0; const places = cellsWith(grid, (s) => s !== SCATTER); const bubbles = [];
    for (let i = 0; i < count; i += 1) { const [c, r] = places.splice(rng(places.length), 1)[0]; bubbles.push({ c, r, x: weighted(g.bubbles, rng) }); }
    return spinFrame(g, grid, { free, mult: bubbles.reduce((a, b) => a + b.x, 0) || 1, ...(count ? { bubbles } : {}) });
  };
  const frames = [one(null)]; const n = freeCount(g, frames[0].specials);
  for (let i = 1; i <= n; i += 1) frames.push(one({ n: i, of: n }));
  return { frames, freeSpins: n };
}

// 91. Building the castle: in the free spins every tower symbol adds a floor, and every floor raises the multiplier. `need` floors are a
// finished tower and one more free spin.
export function castleRound(g, rng) {
  const frames = [spinFrame(g, fresh(g, rng))]; let n = freeCount(g, frames[0].specials); const first = n; let floors = 0;
  for (let i = 1; i <= n; i += 1) {
    const grid = fresh(g, rng); const had = Math.floor(floors / g.need); floors = Math.min(g.maxMult - 1, floors + countSpecial(grid)); const now = Math.floor(floors / g.need);
    const f = spinFrame(g, grid, { free: { n: i, of: n }, mult: 1 + floors }); if (now > had) { n += now - had; f.levelUp = true; }
    f.meter = { got: floors % g.need, need: g.need, level: now }; frames.push(f);
  }
  return { frames, freeSpins: first ? n : 0 };
}

// 92. A black hole on the board swallows itself and the three small symbols; new ones fall in and the multiplier grows.
export function holeRound(g, rng) {
  let grid = fresh(g, rng); let mult = 1; const frames = [spinFrame(g, grid)];
  while (countSpecial(grid) && frames.length < 12) {
    const gone = new Set(cellsWith(grid, (s) => s === SCATTER || PAY.indexOf(s) >= 0 && PAY.indexOf(s) < 3).map(([c, r]) => key(c, r)));
    const f = frames[frames.length - 1]; f.gone = [...gone].map((k) => k.split('-').map(Number)); f.hole = cellsWith(grid, (s) => s === SCATTER)[0];
    const next = refill(g, rng, grid, gone); grid = next.grid; mult = Math.min(g.maxMult, mult + 1);
    frames.push({ ...spinFrame(g, grid, { mult }), kind: 'fall', drop: next.drop });
  }
  return { frames, freeSpins: 0 };
}

// 93. The forge: three or more equal symbols that touch are paid and melt into ONE symbol of the next value. An anvil doubles the prizes of
// the melt it sees and is used up.
export function forgeRound(g, rng) {
  let grid = fresh(g, rng); const frames = []; let drop = null;
  for (;;) {
    const f = { ...spinFrame(g, grid), ...(drop ? { kind: 'fall', drop } : {}) }; frames.push(f);
    if (!f.wins.length || frames.length >= GUARD) break;
    const gone = winCells(f); const next = grid.map((col) => [...col]); const made = [];
    if (f.specials) { f.mult = 2; f.win = sum(f.wins) * 2; cellsWith(grid, (s) => s === SCATTER).forEach(([c, r]) => gone.add(key(c, r))); }
    for (const w of f.wins) {
      const up = PAY[PAY.indexOf(w.symbol) + 1]; if (!up) continue; // nothing is worth more than the best one
      const own = w.cells.filter(([c, r]) => grid[c][r] === w.symbol).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
      next[own[0]][own[1]] = up; gone.delete(key(...own)); made.push(own);
    }
    f.gone = [...gone].map((k) => k.split('-').map(Number)); f.made = made;
    const r = refill(g, rng, next, gone); grid = r.grid; drop = r.drop;
  }
  return { frames, freeSpins: 0 };
}

// 94. Through the ages: the free spins are split in four equal parts, and every age multiplies more.
export const AGES = [1, 2, 3, 5];
export function agesRound(g, rng) {
  const frames = [spinFrame(g, fresh(g, rng))]; const n = freeCount(g, frames[0].specials);
  for (let i = 1; i <= n; i += 1) { const age = Math.floor(((i - 1) * 4) / n); frames.push(spinFrame(g, fresh(g, rng), { free: { n: i, of: n }, mult: AGES[age], age })); }
  return { frames, freeSpins: n };
}

// 95. Winning glass breaks, the rest falls; every break in a row multiplies more. The free spins climb a steeper ladder.
export function glassRound(g, rng) {
  const chain = (free) => {
    let grid = fresh(g, rng); const ladder = free ? g.freeLadder : g.ladder; const out = [spinFrame(g, grid, { free, mult: ladder[0] })];
    while (out[out.length - 1].wins.length && out.length < GUARD) { const r = refill(g, rng, grid, winCells(out[out.length - 1])); grid = r.grid; out.push({ ...spinFrame(g, grid, { free, mult: ladder[Math.min(out.length, ladder.length - 1)] }), kind: 'fall', drop: r.drop, shatter: true }); }
    return out;
  };
  const frames = chain(null); const n = freeCount(g, Math.max(...frames.map((f) => f.specials)));
  for (let i = 1; i <= n; i += 1) frames.push(...chain({ n: i, of: n }));
  return { frames, freeSpins: n };
}

// 96. Two sets of three reels turn together, day and night, each with its own lines. When both pay, everything is doubled. In the free
// spins the night shows the same picture as the day.
export function twinRound(g, rng) {
  const one = (free) => {
    let grid = fresh(g, rng); if (free) grid = [...grid.slice(0, 3), ...grid.slice(0, 3).map((col) => [...col])];
    const side = (from) => lineWins({ ...g, paylines: g.half }, grid.slice(from, from + 3)).map((w) => ({ ...w, line: w.line + (from ? g.half.length : 0), cells: w.cells.map(([c, r]) => [c + from, r]) }));
    const day = side(0); const night = side(3); const wins = [...day, ...night]; const mult = day.length && night.length ? 2 : 1;
    return { kind: 'spin', grid, wins, win: sum(wins) * mult, mult, specials: countSpecial(grid), ...(free ? { free } : {}) };
  };
  const frames = [one(null)]; const n = freeCount(g, frames[0].specials);
  for (let i = 1; i <= n; i += 1) frames.push(one({ n: i, of: n }));
  return { frames, freeSpins: n };
}

// 97. The hunt: in the free spins every line that pays hits the monster (a wild in it hits twice). A beaten monster pays its prize, gives
// three more spins, and a stronger one comes.
export function monsterRound(g, rng) {
  const frames = [spinFrame(g, fresh(g, rng))]; let n = freeCount(g, frames[0].specials); const any = n > 0; let level = 0; let max = g.need; let hp = max;
  for (let i = 1; i <= n; i += 1) {
    const f = spinFrame(g, fresh(g, rng), { free: { n: i, of: n } }); const hit = f.wins.reduce((a, w) => a + (w.cells.some(([c, r]) => f.grid[c][r] === WILD) ? 2 : 1), 0);
    hp = Math.max(0, hp - hit); f.monster = { hp, max, level, hit }; frames.push(f);
    if (hp === 0 && level < g.prizes.length) {
      n += 3; frames.push({ kind: 'prize', win: g.prizes[level], level }); level += 1; max = level < g.prizes.length ? g.need + level * 2 : 0; hp = max;
    }
    if (level >= g.prizes.length) break; // the last monster is beaten: the hunt is over
  }
  return { frames, freeSpins: any ? n : 0 };
}

// 98. The treasure map: a way over fourteen islands. Every throw (1 to 3) moves the ship, and the island it stops at is paid; the treasure
// lies on the last one. Three map symbols give five throws, every one more another throw.
export function mapRound(g, rng) {
  const frames = [spinFrame(g, fresh(g, rng))];
  if (frames[0].specials >= 3) {
    const path = [...g.prizes]; for (let i = path.length - 2; i > 0; i -= 1) { const j = rng(i + 1); [path[i], path[j]] = [path[j], path[i]]; } // the treasure stays at the end
    let at = -1; let left = frames[0].specials + 2;
    while (left > 0 && at < path.length - 1) { const roll = 1 + rng(3); at = Math.min(path.length - 1, at + roll); left -= 1; frames.push({ kind: 'step', path, roll, at, left, win: path[at] }); }
  }
  return { frames, freeSpins: 0 };
}

// 99. When nothing pays (any more) and a magnet is on the board, it pulls every piece of the most common symbol to itself.
export function magnetRound(g, rng) {
  let grid = fresh(g, rng); const frames = [spinFrame(g, grid)];
  while (frames.length < GUARD) {
    const f = frames[frames.length - 1];
    if (f.wins.length) { const r = refill(g, rng, grid, winCells(f)); grid = r.grid; frames.push({ ...spinFrame(g, grid), kind: 'fall', drop: r.drop }); continue; }
    const magnet = cellsWith(grid, (s) => s === SCATTER)[0]; if (!magnet) break;
    const target = PAY.map((s) => [s, cellsWith(grid, (x) => x === s)]).sort((a, b) => b[1].length - a[1].length)[0]; const [mc, mr] = magnet;
    // the nearest places, found step by step from the magnet, so that they always touch each other
    const near = []; const seen = new Set([key(mc, mr)]); const todo = [[mc, mr]];
    while (near.length <= target[1].length) { const [c, r] = todo.shift(); near.push([c, r]); for (const [a, b] of [[c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]]) if (grid[a]?.[b] !== undefined && !seen.has(key(a, b)) && grid[a][b] !== SCATTER) { seen.add(key(a, b)); todo.push([a, b]); } if (!todo.length) break; }
    const next = grid.map((col) => [...col]); const inside = new Set(near.map(([c, r]) => key(c, r))); const holes = target[1].filter(([c, r]) => !inside.has(key(c, r)));
    const pushed = near.filter(([c, r]) => grid[c][r] !== target[0] && !(c === mc && r === mr)).map(([c, r]) => grid[c][r]); const cells = [];
    near.forEach(([c, r]) => { if (grid[c][r] !== target[0]) cells.push([c, r]); next[c][r] = target[0]; }); holes.forEach(([c, r]) => { next[c][r] = pushed.shift() ?? target[0]; cells.push([c, r]); });
    grid = next; frames.push({ ...spinFrame(g, grid), kind: 'morph', cells, magnet });
  }
  return { frames, freeSpins: 0 };
}

// 100. The reels grow into the sky: every win adds a row and gives a respin, from 3 rows up to 6. In the free spins they start at 4.
export function skyRound(g, rng) {
  const climb = (from, free) => {
    const out = []; let rows = from;
    for (;;) { const f = spinFrame(g, fresh({ ...g, shape: Array(g.reels).fill(rows) }, rng), { free }); f.rows = rows; if (rows > from) f.grow = true; out.push(f); if (!f.win || rows >= 6) break; rows += 1; }
    return out;
  };
  const frames = climb(3, null); const n = freeCount(g, frames[0].specials);
  for (let i = 1; i <= n; i += 1) frames.push(...climb(4, { n: i, of: n }));
  return { frames, freeSpins: n };
}

// 101. Candy storm on 8 x 8. A group of 7 makes a striped candy that clears its whole row, a group of 10 a colour bomb that takes (and pays)
// every piece of the most common colour. Every explosion in a row climbs the ladder.
export const STRIPE_FROM = 7; export const BOMB_FROM = 10;
export function stormRound(g, rng) {
  const chain = (free) => {
    let grid = fresh(g, rng); let drop = null; const out = [];
    for (;;) {
      const mult = g.ladder[Math.min(out.length, g.ladder.length - 1)]; const f = { ...spinFrame(g, grid, { free, mult }), ...(drop ? { kind: 'fall', drop } : {}) }; out.push(f);
      if (!f.wins.length || out.length >= GUARD) break;
      const gone = winCells(f); const rows = new Set(); let bomb = false;
      for (const w of f.wins) { if (w.count >= BOMB_FROM) bomb = true; else if (w.count >= STRIPE_FROM) rows.add(w.cells.find(([c, r]) => grid[c][r] === w.symbol)[1]); }
      if (bomb) {
        const [symbol, cells] = PAY.map((s) => [s, cellsWith(grid, (x, c, r) => x === s && !gone.has(key(c, r)))]).sort((a, b) => b[1].length - a[1].length)[0];
        if (cells.length >= TIER_MIN) { const w = { symbol, count: cells.length, pay: g.paytable[symbol][[...Object.keys(g.paytable[symbol])].map(Number).filter((n) => n <= cells.length).pop()], cells, bomb: true }; f.wins = [...f.wins, w]; f.win = sum(f.wins) * mult; f.bomb = symbol; }
        cells.forEach(([c, r]) => gone.add(key(c, r)));
      }
      if (rows.size) { f.rowsGone = [...rows]; cellsWith(grid, (s, c, r) => rows.has(r) && s !== SCATTER).forEach(([c, r]) => gone.add(key(c, r))); }
      f.gone = [...gone].map((k) => k.split('-').map(Number)); const n = refill(g, rng, grid, gone); grid = n.grid; drop = n.drop;
    }
    return out;
  };
  const frames = chain(null); const n = Math.max(...frames.map((f) => f.specials)) >= 3 ? g.bonusSpins : 0;
  for (let i = 1; i <= n; i += 1) frames.push(...chain({ n: i, of: n }));
  return { frames, freeSpins: n };
}
const TIER_MIN = 5;

// 102. The giant board, 8 x 10. Groups of 8 or more pay. A wild of 2 x 2 or 3 x 3 can fall on the board. Every win of the round climbs: two
// lead into the clouds, four to the throne, and there the lightning leaves multipliers in the last free spins.
export const CLOUDS = 2; export const THRONE = 4;
export function empireRound(g, rng) {
  const frames = []; let wins = 0; const levelOf = () => (wins >= THRONE ? 2 : wins >= CLOUDS ? 1 : 0);
  const chain = (free) => {
    let grid = fresh(g, rng); let drop = null; let giant = null; let bolts = null; const start = frames.length;
    if (rng(1000) < (free ? 500 : g.giant)) { const size = rng(4) ? 2 : 3; giant = { c: rng(g.reels - size + 1), r: rng(g.shape[0] - size + 1), size }; grid = grid.map((col, c) => col.map((s, r) => (c >= giant.c && c < giant.c + size && r >= giant.r && r < giant.r + size ? WILD : s))); }
    if (free) { const places = cellsWith(grid, () => true); bolts = Array.from({ length: 1 + rng(3) }, () => { const [c, r] = places.splice(rng(places.length), 1)[0]; return { c, r, x: weighted(g.bolts, rng) }; }); }
    const mult = bolts ? bolts.reduce((a, b) => a + b.x, 0) : 1;
    for (;;) {
      const f = { ...spinFrame(g, grid, { free, mult }), ...(drop ? { kind: 'fall', drop } : { ...(giant ? { giant } : {}), ...(bolts ? { bubbles: bolts } : {}) }) }; frames.push(f);
      if (f.wins.length && !free) wins += 1; f.level = free ? 2 : levelOf(); f.meter = { got: free ? THRONE : Math.min(THRONE, wins), need: THRONE, level: f.level };
      if (!f.wins.length || frames.length - start >= GUARD) break;
      const gone = winCells(f);
      if (giant) { for (let c = giant.c; c < giant.c + giant.size; c += 1) for (let r = giant.r; r < giant.r + giant.size; r += 1) if (gone.has(key(c, r))) { for (let a = giant.c; a < giant.c + giant.size; a += 1) for (let b = giant.r; b < giant.r + giant.size; b += 1) gone.add(key(a, b)); } giant = null; }
      f.gone = [...gone].map((k) => k.split('-').map(Number)); const n = refill(g, rng, grid, gone); grid = n.grid; drop = n.drop;
    }
  };
  chain(null); const n = wins >= THRONE ? g.bonusSpins : 0;
  for (let i = 1; i <= n; i += 1) chain({ n: i, of: n });
  return { frames, freeSpins: n };
}

// 115. Three giant reels with one symbol each. When the first two are equal and nothing pays, the last one may turn once more. A star on
// the middle reel lights the stage: free spins in which every win raises the multiplier.
export function giantRound(g, rng) {
  const one = (free, mult) => {
    const grid = fresh(g, rng); const out = [spinFrame(g, grid, { mult, free })]; const base = grid[0][0] === WILD ? grid[1][0] : grid[0][0];
    if (!out[0].win && base !== SCATTER && [WILD, base].includes(grid[1][0]) && rng(1000) < g.chance) out.push({ ...spinFrame(g, [grid[0], grid[1], [draw(g, 2, rng, true)]], { mult, free }), specials: 0, keep: [0, 1] });
    return out;
  };
  const frames = one(null, 1); const n = frames[0].specials ? g.bonusSpins : 0; let mult = 2;
  for (let i = 1; i <= n; i += 1) { const l = one({ n: i, of: n }, mult); frames.push(...l); if (l.some((f) => f.win > 0)) mult += 1; }
  return { frames, freeSpins: n };
}

// 116. Three rings around one centre. A ray pays when its three places are equal. Sometimes, and in every free spin, a ring moves one
// place on after the stop and everything is counted again.
export function ringsRound(g, rng) {
  const one = (free) => {
    let grid = fresh(g, rng); const out = [spinFrame(g, grid, { free })]; const turns = free ? 2 : rng(1000) < g.turn ? 1 : 0;
    for (let i = 0; i < turns; i += 1) { const ring = i ? 0 : 2; grid = grid.map((l, c) => (c === ring ? [draw(g, c, rng, true), ...l.slice(0, -1)] : l)); out.push({ ...spinFrame(g, grid, { free }), specials: 0, kind: 'turn', ring }); }
    return out;
  };
  const frames = one(null); const n = freeCount(g, frames[0].specials);
  for (let i = 1; i <= n; i += 1) frames.push(...one({ n: i, of: n }));
  return { frames, freeSpins: n };
}

// 117. The three reels in the middle can come together as one: a symbol of 3 x 3 places. In the free spins they always do.
export function megaRound(g, rng) {
  const one = (free) => {
    const grid = fresh(g, rng); if (!free && rng(1000) >= g.mega) return spinFrame(g, grid, { free });
    const symbol = weighted([...PAY.map((s, i) => [s, g.megaWeights[i]]), [WILD, g.megaWeights[7]], ...(free ? [] : [[SCATTER, g.megaWeights[8]]])], rng);
    return spinFrame(g, grid.map((l, c) => (c >= 1 && c <= 3 ? l.map(() => symbol) : l)), { free, giant: { c: 1, r: 0, size: 3, name: symbol } });
  };
  const frames = [one(null)]; const n = freeCount(g, frames[0].specials);
  for (let i = 1; i <= n; i += 1) frames.push(one({ n: i, of: n }));
  return { frames, freeSpins: n };
}

// 118. The buttons call the lift: two of them start it on the first floor, every one more a floor higher. On each floor it is drawn
// whether it goes on; where it stops, that floor pays. The top floor is the jackpot.
export function towerRound(g, rng) {
  const frames = [spinFrame(g, fresh(g, rng))]; const n = frames[0].specials;
  if (n >= 2) { let at = Math.min(g.prizes.length - 1, n - 2); while (at < g.prizes.length - 1 && rng(1000) < g.lift) at += 1; frames.push({ kind: 'lift', from: Math.min(g.prizes.length - 1, n - 2), at, win: g.prizes[at] }); }
  return { frames, freeSpins: 0 };
}
