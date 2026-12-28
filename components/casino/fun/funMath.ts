import { randomInt } from './rush/shims/crypto';

// ---- Galaxy Reels: 5 x 3, 243 ways (a symbol pays when it is on 3+ reels in a row from the left) -------------------------
export const GALAXY = ['STAR', 'MOON', 'COMET', 'SATURN', 'ROCKET', 'ALIEN', 'GALAXY', 'WILD'] as const;
// Pays per way, as multiples of the bet, for 3 / 4 / 5 reels. Every symbol is equally likely, so the return is exact: see galaxyRtp().
const FACTOR = [0.4, 0.5, 0.6, 0.8, 1, 1.2, 1.5, 2];
const BASE: Record<number, number> = { 3: 1, 4: 2.5, 5: 6.8 };
export const galaxyPay = (sym: number, reels: number) => Math.round(FACTOR[sym] * BASE[reels] * 100) / 100;
export const spinGalaxy = () => Array.from({ length: 5 }, () => Array.from({ length: 3 }, () => randomInt(0, GALAXY.length)));
export function scoreGalaxy(grid: number[][]) {
  const wins: { sym: number; reels: number; ways: number; mult: number }[] = [];
  for (let s = 0; s < GALAXY.length; s += 1) {
    let ways = 1; let reels = 0;
    for (const reel of grid) { const n = reel.filter((x) => x === s).length; if (!n) break; ways *= n; reels += 1; }
    if (reels >= 3) wins.push({ sym: s, reels, ways, mult: galaxyPay(s, reels) * ways });
  }
  return { wins, mult: Math.round(wins.reduce((a, w) => a + w.mult, 0) * 100) / 100 };
}
export function galaxyRtp() {
  const mean = 3 / GALAXY.length; const none = (1 - 1 / GALAXY.length) ** 3; let r = 0;
  for (let s = 0; s < GALAXY.length; s += 1) for (const n of [3, 4, 5]) r += mean ** n * (n < 5 ? none : 1) * galaxyPay(s, n);
  return r;
}

// ---- Gem Cascade: 6 x 5, runs of 3+ from the left on a row, winners burst and new gems fall ---------------------------------
export const GEMS = ['BLUE', 'GREEN', 'YELLOW', 'PURPLE', 'RING', 'CROWN', 'WILD'] as const;
export type GemId = (typeof GEMS)[number];
export const GEM_WEIGHTS: Record<GemId, number> = { BLUE: 18, GREEN: 16, YELLOW: 14, PURPLE: 12, RING: 9, CROWN: 6, WILD: 3 };
const GEM_PAY: Record<GemId, number> = { BLUE: 0.2, GREEN: 0.25, YELLOW: 0.3, PURPLE: 0.4, RING: 0.7, CROWN: 1.5, WILD: 0 };
const RUN: Record<number, number> = { 3: 1, 4: 3, 5: 10, 6: 40 };
export const GEM_SCALE = 4.8;
export interface GemCell { reel: number; cell: number }
const GEM_TOTAL = Object.values(GEM_WEIGHTS).reduce((a, b) => a + b, 0);
export function randomGem(): GemId {
  let r = randomInt(0, GEM_TOTAL);
  for (const g of GEMS) { if (r < GEM_WEIGHTS[g]) return g; r -= GEM_WEIGHTS[g]; }
  return 'BLUE';
}
export const gemPay = (g: GemId, run: number) => Math.round(GEM_PAY[g] * RUN[run] * GEM_SCALE * 100) / 100;
export const spinGems = (): GemId[][] => Array.from({ length: 6 }, () => Array.from({ length: 5 }, randomGem));
export function scoreGems(grid: string[][]) {
  const cells: GemCell[] = []; let mult = 0;
  for (let cell = 0; cell < 5; cell += 1) {
    const head = grid.map((r) => r[cell]).find((x) => x !== 'WILD') as GemId | undefined;
    if (!head) continue;
    let run = 0;
    while (run < 6 && (grid[run][cell] === head || grid[run][cell] === 'WILD')) run += 1;
    if (run >= 3) { mult += gemPay(head, run); for (let reel = 0; reel < run; reel += 1) cells.push({ reel, cell }); }
  }
  return { cells, mult: Math.round(mult * 100) / 100 };
}
/** Winners leave, the rest slide down, new gems fill the top of each column. */
export function refillGems(grid: string[][], winners: GemCell[]): string[][] {
  return grid.map((col, reel) => {
    const gone = new Set(winners.filter((w) => w.reel === reel).map((w) => w.cell));
    return [...Array.from(gone, randomGem), ...col.filter((_, i) => !gone.has(i))];
  });
}
export function playGems() {
  let grid: string[][] = spinGems(); let total = 0;
  for (;;) { const s = scoreGems(grid); if (!s.cells.length) return total; total += s.mult; grid = refillGems(grid, s.cells); }
}

// ---- American roulette (0 and 00): a bet on n numbers returns 36 / n times the chip (the five-number bet 7) ------------------------
export const POCKETS = ['0', '00', ...Array.from({ length: 36 }, (_, i) => String(i + 1))];
export const spinPocket = () => POCKETS[randomInt(0, POCKETS.length)];
export const rouletteReturn = (numbers: string[], pocket: string) => (numbers.includes(pocket) ? Math.floor(36 / numbers.length) : 0);
