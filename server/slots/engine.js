// Video-slot engine: N reels (3 to 7) x 3 rows, paylines, wild, scatter -> free spins. A game that sets nothing is the
// classic 5 reels x 10 paylines; `game.reels` and `game.paylines` give the others.
// Everything here is pure: the randomness is injected (`rng(n)` returns an integer in [0, n)), so the same code
// drives the real spins (crypto RNG), the RTP calculation and the tests.
export const REELS = 5;
export const ROWS = 3;
export const PAYLINES = [
  [1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [2, 2, 2, 2, 2], [0, 1, 2, 1, 0], [2, 1, 0, 1, 2],
  [0, 0, 1, 2, 2], [2, 2, 1, 0, 0], [1, 0, 0, 0, 1], [1, 2, 2, 2, 1], [0, 1, 1, 1, 0],
];
// Paylines for a layout other than the classic one: every path over the rows (3, or 4-5 in the tall games) that moves at most one row between
// neighbouring reels, calmest first, then `count` of them picked evenly (so the set mixes straight and zig-zag lines).
export function smoothLines(reels, count, rows = ROWS) {
  const paths = [];
  const walk = (acc) => {
    if (acc.length === reels) { paths.push(acc); return; }
    for (const d of [0, -1, 1]) { const n = acc[acc.length - 1] + d; if (n >= 0 && n < rows) walk([...acc, n]); }
  };
  Array.from({ length: rows }, (_, r) => walk([r]));
  const changes = (l) => l.reduce((a, v, i) => a + (i && v !== l[i - 1] ? 1 : 0), 0);
  paths.sort((a, b) => changes(a) - changes(b) || a.join('').localeCompare(b.join('')));
  const n = Math.min(count, paths.length);
  return Array.from({ length: n }, (_, i) => paths[Math.floor((i * paths.length) / n)]);
}
export const linesOf = (game) => game.paylines || PAYLINES;
export const WILD = 'WILD';
export const SCATTER = 'SCATTER';

// Rows on screen: 3, or `game.rows` (4 and 5) in the tall games.
export const rowsOf = (game) => game.rows || ROWS;

// grid[reel][row]. Each reel shows consecutive symbols of its strip (one per row), starting at `stop`.
export function gridFromStops(game, stops) {
  return game.strips.map((strip, r) => Array.from({ length: rowsOf(game) }, (_, row) => strip[(stops[r] + row) % strip.length]));
}

// Expanding wild: a reel that shows a wild becomes wild on all its rows (games with `wildExpand`).
export function expandWilds(game, grid) {
  if (!game.wildExpand) return grid;
  return grid.map((col) => (col.includes(WILD) ? col.map(() => WILD) : col));
}

// Line wins, left to right. A wild substitutes for every symbol except the scatter. Pays are multiples of the
// bet of one line (total stake / number of lines). The best of "wild line" and "symbol line" is paid, once.
export function evaluateLines(game, grid) {
  const wins = [];
  linesOf(game).forEach((line, idx) => {
    const syms = line.map((row, reel) => grid[reel][row]);
    let base = null;
    for (const s of syms) { if (s !== WILD) { base = s; break; } }
    let count = 0;
    if (base === SCATTER) return;
    for (const s of syms) { if (s === base || s === WILD) count += 1; else break; }
    const wildCount = (() => { let n = 0; for (const s of syms) { if (s === WILD) n += 1; else break; } return n; })();
    let best = 0; let bestSym = null; let bestCount = 0;
    if (base && count >= 3 && game.paytable[base]?.[count]) { best = game.paytable[base][count]; bestSym = base; bestCount = count; }
    if (wildCount >= 3 && game.paytable[WILD]?.[wildCount] > best) { best = game.paytable[WILD][wildCount]; bestSym = WILD; bestCount = wildCount; }
    if (best > 0) wins.push({ line: idx, symbol: bestSym, count: bestCount, pay: best });
  });
  return wins;
}

export const countScatters = (grid) => grid.reduce((n, col) => n + col.filter((s) => s === SCATTER).length, 0);

// One spin. `free` = a free spin: pays the free-spin multiplier, scatters neither pay nor retrigger.
export function playSpin(game, rng, { free = false } = {}) {
  const stops = game.strips.map((strip) => rng(strip.length));
  const grid = expandWilds(game, gridFromStops(game, stops));
  const wins = evaluateLines(game, grid);
  const scatters = countScatters(grid);
  // Boost reel (games with `boost`, a strip of multipliers): one more reel that multiplies the line prizes of this spin.
  const boost = game.boost ? game.boost[rng(game.boost.length)] : 1;
  const mult = (free ? game.freeSpinMultiplier : 1) * boost;
  const linePay = wins.reduce((a, w) => a + w.pay, 0) * mult;          // in line bets
  const scatterPay = free ? 0 : (game.scatterPay[scatters] ?? 0);       // in TOTAL bets
  const freeSpinsAwarded = free ? 0 : (game.freeSpins[scatters] ?? 0);
  return { stops, grid, wins, scatters, linePay, scatterPay, freeSpinsAwarded, ...(game.boost ? { boost } : {}) };
}

// A whole round: the base spin and, when it triggers them, all of its free spins. Returns the spins in order
// and the total win in TOTAL bets (stake = 1).
export function playRound(game, rng) {
  const spins = [];
  const first = playSpin(game, rng);
  spins.push({ ...first, free: false, win: first.linePay / linesOf(game).length + first.scatterPay });
  let total = spins[0].win;
  for (let i = 0; i < first.freeSpinsAwarded; i += 1) {
    const s = playSpin(game, rng, { free: true });
    const win = s.linePay / linesOf(game).length;
    spins.push({ ...s, free: true, win });
    total += win;
  }
  return { spins, totalMultiplier: total };
}

// Exact RTP. The reels stop independently, so the expected pay of a line follows from the symbol probabilities of each reel at the
// row the line crosses. (Per row: with an expanding wild the rows of a reel differ.) The symbols after the first one that breaks the
// line do not matter, so the walk stops there. For the scatters, the number each reel can show is combined. Free spins use the same reels.
export function exactRtp(game) {
  const n = game.strips.length;
  const cols = game.strips.map((strip, r) => strip.map((_, stop) => expandWilds(game, [Array.from({ length: rowsOf(game) }, (_x, row) => strip[(stop + row) % strip.length])])[0]));
  const share = cols.map((list) => Array.from({ length: rowsOf(game) }, (_, row) => {
    const m = new Map(); for (const c of list) m.set(c[row], (m.get(c[row]) || 0) + 1);
    return [...m].map(([s, k]) => [s, k / list.length]);
  }));
  const one = { ...game, paylines: [Array(n).fill(0)] };
  const pays = new Map();
  const payOf = (syms) => { // syms: the line up to and including the symbol that breaks it
    const key = syms.join(); let v = pays.get(key);
    if (v === undefined) { v = evaluateLines(one, Array.from({ length: n }, (_, i) => [syms[i] ?? syms[syms.length - 1]])).reduce((a, w) => a + w.pay, 0); pays.set(key, v); }
    return v;
  };
  const lines = linesOf(game);
  let line = 0;
  for (const path of lines) {
    const walk = (r, p, syms, target) => {
      if (r === n) { line += p * payOf(syms); return; }
      for (const [s, q] of share[r][path[r]]) {
        const next = [...syms, s];
        if (s === SCATTER || (s !== WILD && target && s !== target)) line += p * q * payOf(next);
        else walk(r + 1, p * q, next, target || (s === WILD ? null : s));
      }
    };
    walk(0, 1, [], null);
  }
  line /= lines.length;
  let dist = [1]; // dist[k] = chance of k scatters on the screen
  for (const list of cols) {
    const next = [];
    for (const c of list) { const k = countScatters([c]); dist.forEach((p, i) => { next[i + k] = (next[i + k] || 0) + p / list.length; }); }
    dist = Array.from(next, (x) => x || 0);
  }
  const scatterPay = dist.reduce((a, p, k) => a + p * (game.scatterPay[k] ?? 0), 0);
  const freeSpins = dist.reduce((a, p, k) => a + p * (game.freeSpins[k] ?? 0), 0);
  const boostMean = game.boost ? game.boost.reduce((a, b) => a + b, 0) / game.boost.length : 1; // independent of the other reels
  const baseEv = line * boostMean + scatterPay;
  const freeEv = freeSpins * line * boostMean * game.freeSpinMultiplier;
  const rtp = baseEv + freeEv;
  return { rtp, baseEv, freeShare: freeEv / rtp, freeTriggerPerSpin: undefined, combos: game.strips.reduce((a, x) => a * x.length, 1) };
}
