// The board of the games that are not plain reels (ModelSlot.tsx): columns of any height on a 2D canvas. Like reelEngine.ts it only
// animates; every symbol it shows at rest was given to it by the server's round.
import type { Look, Motion } from './slotLooks';
import { canvas as makeCanvas, fit, glowOf, Pace } from './pace';

export type Cell = [number, number]; // [column, row]
export interface Coin { c: number; r: number; value: number; jackpot?: string }
export interface WinShown { cells: Cell[]; line?: number }
export type BoardStyle = 'cells' | 'pillars' | 'steps' | 'vault' | 'tall' | 'windows' | 'frames' | 'glass' | 'gauge' | 'stone' | 'candy' | 'drum';
interface Options { style: BoardStyle; color: [string, string]; lite: boolean; coinText: (c: Coin) => string; captions: Record<string, string>; look?: Look; /** Two boards side by side (three columns each). */ split?: boolean; onStop?: (column: number, symbols: string[]) => void }

const ease = (u: number) => 1 - (1 - u) ** 3;
const bounce = (u: number) => (u < 0.72 ? (u / 0.72) ** 2 : 1 - 0.09 * Math.sin(((u - 0.72) / 0.28) * Math.PI));
const LINE = ['#ffd34d', '#4dd8ff', '#7dff6b', '#d59bff', '#ff9a4d', '#ff6b8f', '#5fffd0', '#ffffff'];
/** Mixes two #rrggbb colours. */
export const mix = (a: string, b: string, u: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - u) + parseInt(b.slice(i, i + 2), 16) * u).toString(16).padStart(2, '0')).join('')}`;

/** The colour behind the symbols: the game's own. Golden games get the second colour, made vivid, or gold would lie on gold. */
const panelOf = (a: string, b: string) => {
  const [r, , l] = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16)); if (r - l < 95 || r < 150) return a;
  const v = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16)); const top = Math.max(...v); const low = Math.min(...v); if (top - low < 14) return '#6a34c8';
  return `#${v.map((x) => Math.round(Math.max(0, ((x - low * 0.75) / (top - low * 0.75)) * 178)).toString(16).padStart(2, '0')).join('')}`;
};
interface Anim { t: number; d: number; draw: (u: number) => void; done: () => void }

export class Board {
  private g: CanvasRenderingContext2D;
  private raf = 0; private last = 0; private clock = 0; private dead = false; private dirty = true;
  private anims: Anim[] = [];
  private W = 1; private H = 1;
  private grid: string[][]; private offs: Map<string, { dx: number; dy: number; s?: number; fly?: boolean; /** turned like a card: 1 = the picture, 0 = its edge, -1 = the back */ card?: number }> = new Map();
  private reel: ({ pos: number; v: number; strip: string[] } | null)[] = []; // a turning column
  private coins = new Map<string, Coin>(); private hold = false;
  private wins: WinShown[] = []; private marked = new Set<string>(); private winAt = 0;
  private speed = 1; private rings: { c: number; r: number; u: number }[] = [];
  private shards: { c: number; r: number; name: string }[] = []; private burst = 0; private bubbles: { c: number; r: number; x: number }[] = []; private rise = 1;
  private giant: { c: number; r: number; size: number; name?: string } | null = null; private giantY = 0; private beams: { row: number; u: number }[] = [];
  private swap: Record<string, string> = {}; // another picture for a symbol (the ages of the time machine)
  private names: string[];
  private trying: (() => void) | null = null;
  private pace = new Pace(); private active: boolean[] = []; private half = false;
  private ready = new Map<string, HTMLCanvasElement>(); // symbols at the size they are shown, with their caption: plain, turning (smeared) and shining
  private labels = new Map<string, HTMLCanvasElement>(); private plate: { key: string; pic: HTMLCanvasElement } | null = null; private plates = new Map<string, HTMLCanvasElement>(); // the board behind the symbols
  // the 3D machine ('drum'): how far one row turns the reel, its radius, the middle of the window, the height of a row in the middle
  private motion: Motion = 'roll'; private stuck: Cell[] = []; private links: number[] = []; private away = false; // away = the symbols have left, the new ones are not there yet
  private kept: number[] = [];
  private drum = { sin: 0.8, step: 0, R: 0, mid: 0, row: 0, w: 0, x0: 0 }; private phase = 0; private shade: HTMLCanvasElement | null = null; private twirl: { c: number; r: number; at: number } | null = null; private nextTwirl = 3;
  private geo: { key: string; hs: number[]; at: { x: number; y: number; w: number; h: number }[][] } = { key: '', hs: [], at: [] };

  constructor(private canvas: HTMLCanvasElement, private pics: Record<string, CanvasImageSource>, grid: string[][], private o: Options) {
    this.g = canvas.getContext('2d')!; this.grid = grid; this.motion = o.look?.motion ?? 'roll'; this.names = Object.keys(pics).filter((n) => /^S\d$/.test(n));
    this.resize(); this.raf = requestAnimationFrame(this.tick);
  }
  destroy() { this.dead = true; this.trying?.(); cancelAnimationFrame(this.raf); this.anims.splice(0).forEach((a) => a.done()); }
  setSpeed(s: number) { this.speed = s; }
  resize() {
    const k = Math.min(this.o.lite ? 1.25 : 2, window.devicePixelRatio || 1) * this.pace.quality; const w = this.canvas.clientWidth || 800; const h = this.canvas.clientHeight || 450; const f = Math.min(1, 2400 / (w * k));
    this.canvas.width = Math.round(w * k * f); this.canvas.height = Math.round(h * k * f); this.W = this.canvas.width; this.H = this.canvas.height; this.dirty = true;
    this.ready.clear(); this.labels.clear(); this.plate = null; this.plates.clear(); this.shade = null; this.geo.key = '';
    // everything a spin needs is made now, not while the columns turn
    const heights = this.o.style === 'tall' ? [2, 3, 4, 5, 6] : [this.grid[0].length]; const sizes = new Set(heights.map((n) => { const p = this.place(0, 0, this.o.style === 'tall' ? this.grid.map(() => n) : this.grid.map((x) => x.length)); return this.sizeOf(p.w, p.h); }));
    for (const n of Object.keys(this.pics)) for (const z of sizes) { this.sprite(n, z, 'plain'); if (n !== 'WILD' && n !== 'SCATTER') this.sprite(n, z, 'turn'); }
  }
  private sizeOf(w: number, h: number) { if (this.o.style === 'drum') return Math.max(8, Math.round(Math.min(this.drum.w, this.drum.row) * 0.94)); return Math.max(8, Math.round(Math.min(w, h) * 0.97)); }
  private sprite(name: string, size: number, kind: 'plain' | 'bare' | 'turn' | 'glow' | 'side'): HTMLCanvasElement | null {
    const key = `${kind}|${name}|${size}`; const had = this.ready.get(key); if (had) return had;
    const pic = (this.pics[this.swap[name]] ?? this.pics[name]) as HTMLImageElement | HTMLCanvasElement | undefined; if (!pic) return null;
    let out: HTMLCanvasElement;
    if (kind === 'plain' || kind === 'bare') {
      const w = 'naturalWidth' in pic ? pic.naturalWidth : pic.width; const h = 'naturalHeight' in pic ? pic.naturalHeight : pic.height; out = this.o.look?.tile ? this.tile(pic, w, h, size) : fit(pic, w, h, size, size);
      const cap = kind === 'plain' ? this.o.captions[name] : '';
      if (cap) { const g = out.getContext('2d')!; g.font = `900 ${size * 0.2}px Georgia, serif`; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.lineJoin = 'round'; g.strokeStyle = '#1a0408'; g.lineWidth = size * 0.055; g.strokeText(cap, size / 2, size * 0.96); g.fillStyle = '#ffd860'; g.fillText(cap, size / 2, size * 0.96); }
    } else if (kind === 'side') { out = makeCanvas(size, size); const g = out.getContext('2d')!; g.drawImage(this.sprite(name, size, 'plain')!, 0, 0); g.globalCompositeOperation = 'source-atop'; g.fillStyle = 'rgba(70,16,60,.5)'; g.fillRect(0, 0, size, size);
    } else if (kind === 'glow') out = glowOf(this.sprite(name, size, 'plain')!, '#ffb52e');
    else { const one = this.sprite(name, size, 'plain')!; out = makeCanvas(size, size * 1.3); const g = out.getContext('2d')!; const n = 10; g.globalAlpha = 0.17; for (let i = 0; i < n; i += 1) g.drawImage(one, 0, (i / (n - 1)) * size * 0.3); }
    if (this.ready.size > 220) this.ready.clear(); this.ready.set(key, out); return out;
  }

  /** The older pictures are square tiles: their dark corners are cut off and they get a thin golden edge. */
  private tile(pic: CanvasImageSource, w: number, h: number, size: number) {
    const cut = w * 0.035; const c = makeCanvas(size, size); const g = c.getContext('2d')!; const all = fit(pic, w, h, size * 1.07, size * 1.07); g.imageSmoothingQuality = 'high'; const e = size * 0.03; g.beginPath(); g.roundRect(e, e, size - 2 * e, size - 2 * e, size * (this.o.look?.stuff === 'discs' || this.o.look?.stuff === 'bubble' ? 0.36 : 0.17)); g.save(); g.clip(); g.drawImage(all, -size * 0.035, -size * 0.035); g.restore(); g.strokeStyle = '#ffd97a'; g.lineWidth = Math.max(1, size * 0.022); g.stroke(); void cut; return c;
  }

  // ---- geometry: where a cell stands -----------------------------------------------------------------------------
  private cell(c: number, r: number) {
    let same = this.geo.key !== '' && this.geo.hs.length === this.grid.length; if (same) for (let i = 0; i < this.grid.length; i += 1) if (this.geo.hs[i] !== this.grid[i].length) { same = false; break; }
    if (!same) { const hs = this.grid.map((x) => x.length); this.geo = { key: hs.join(), hs, at: hs.map((n, i) => Array.from({ length: n }, (_, k) => this.place(i, k, hs))) }; }
    return this.geo.at[c][r] ?? this.place(c, r, this.geo.hs);
  }
  private place(c: number, r: number, heights: number[]) {
    const n = heights.length; const pad = this.H * 0.035; const max = Math.max(...heights); const gap = this.H * 0.012;
    if (this.o.style === 'drum') { // round reels: the rows in the middle are higher than the ones that turn away
      const edge = Math.min(this.H, this.W) * 0.085; const g3 = this.H * 0.014; const w = Math.min((this.W - 2 * edge - (n - 1) * g3) / n, ((this.H - 2 * edge) / max) * (n > 3 ? 1.6 : 1.75)); const all = Math.min(this.H - 2 * edge, w * max * (max > 1 ? 1.12 : 1.25));
      const ha = max > 1 ? 0.93 : 0.58; const step = (2 * ha) / max; const R = all / 2 / Math.sin(ha); const x0 = (this.W - n * w - (n - 1) * g3) / 2; const mid = this.H / 2; this.drum = { sin: Math.sin(ha), step, R, mid, row: R * step, w, x0 };
      const at = (v: number) => mid + R * Math.sin(Math.max(-1.55, Math.min(1.55, (v - max / 2) * step))); return { x: x0 + c * (w + g3), y: at(r), w, h: at(r + 1) - at(r) };
    }
    if (this.o.style === 'tall') { // columns of the same height, cut into 2 to 6 pieces
      const w = Math.min((this.W - 2 * pad - (n - 1) * gap) / n, this.H * 0.42); const h = (this.H - 2 * pad) / heights[c]; const x0 = (this.W - n * w - (n - 1) * gap) / 2;
      return { x: x0 + c * (w + gap), y: pad + r * h, w, h };
    }
    const stand = heights.every((x) => x === max) && max > 1 && !this.o.split ? this.o.look?.stand ?? 'flat' : 'flat'; const sway = stand === 'flat' ? 0 : this.H * 0.11;
    const h = (this.H - 2 * pad - sway) / max; const w = Math.min((this.W - 2 * pad - (n - 1) * gap) / (n + (this.o.split ? 0.42 : 0)), h * (max === 1 ? 0.86 : this.o.style === 'cells' || this.o.style === 'candy' ? 1.85 : 1.9)); const mid = this.o.split ? w * 0.42 : 0; const x0 = (this.W - n * w - (n - 1) * gap - mid) / 2;
    return { x: x0 + c * (w + gap) + (c >= n / 2 ? mid : 0), y: pad + ((max - heights[c]) / 2 + r) * h + sway * (n < 2 ? 0 : stand === 'wave' ? 0.5 + 0.5 * Math.sin((c / (n - 1)) * Math.PI * 2) : stand === 'stairs' ? 1 - c / (n - 1) : stand === 'arch' ? (2 * c / (n - 1) - 1) ** 2 : stand === 'valley' ? 1 - (2 * c / (n - 1) - 1) ** 2 : stand === 'zigzag' ? c % 2 : 0), w, h };
  }

  /** The place of a row that is on its way (`v` = 1.4: between the second and the third). */
  private roll(c: number, v: number) { const p = this.cell(c, 0); return this.o.style === 'drum' ? this.place(c, v, this.geo.hs) : { x: p.x, y: p.y + v * p.h, w: p.w, h: p.h }; }

  private run(ms: number, draw: (u: number) => void) { return new Promise<void>((done) => { if (this.dead) done(); else this.anims.push({ t: 0, d: Math.max(1, ms / this.speed) / 1000, draw, done }); }); }
  wait(ms: number) { return this.run(ms, () => {}); }

  // ---- what can happen ----------------------------------------------------------------------------------------------
  clear() { this.wins = []; this.marked.clear(); this.dirty = true; }
  set(grid: string[][]) { this.grid = grid; this.reel = []; this.offs.clear(); this.coins.clear(); this.hold = false; this.clear(); }
  /** Changes what lies on the board without a movement (what a giant symbol covers). */
  put(grid: string[][]) { this.grid = grid; this.dirty = true; }
  /** Every column starts to turn (`keep` = columns that stay). */
  start(keep: number[] = []) { this.kept = keep; this.clear(); this.bubbles = []; this.giant = null; this.coins.clear(); this.hold = false; this.links = [];
    if (this.motion !== 'roll' && this.motion !== 'up') { this.leave(keep); return; }
    this.reel = this.grid.map((col, c) => (keep.includes(c) ? null : { pos: 0, v: 0, strip: [...Array.from({ length: 14 }, () => this.any()), ...col] })); }
  /** The other ways to make room: the symbols fall out, turn their backs, or burst. */
  private leave(keep: number[]) {
    this.away = false; const cells = this.grid.flatMap((col, c) => (keep.includes(c) ? [] : col.map((_, r): [string, number, number] => [`${c}-${r}`, c, r]))); const n = Math.max(...this.grid.map((x) => x.length)); const m = this.motion;
    void this.run(m === 'drop' ? 420 : 320, (u) => cells.forEach(([k, c, r]) => { const v = Math.max(0, Math.min(1, u * 1.5 - (m === 'drop' ? (c + (n - r) * 0.5) * 0.06 : ((c * 7 + r * 3) % 5) * 0.09))); this.offs.set(k, m === 'drop' ? { dx: 0, dy: v * v * (n + 0.5) } : m === 'flip' ? { dx: 0, dy: 0, card: 1 - 2 * v } : { dx: 0, dy: 0, s: 1 - v }); })).then(() => { if (!this.landing) this.away = true; });
  }
  private landing = false;
  /** ... and the new ones come the same way. */
  private async arrive(grid: string[][], coins: Coin[]) {
    this.landing = true; await this.wait(330); if (this.dead) return; const m = this.motion; const n = Math.max(...grid.map((x) => x.length)); const keep = this.kept;
    const cells = grid.flatMap((col, c) => (keep.includes(c) ? [] : col.map((_, r): [string, number, number] => [`${c}-${r}`, c, r]))); cells.forEach(([k]) => this.offs.set(k, m === 'drop' ? { dx: 0, dy: -n - 1 } : m === 'flip' ? { dx: 0, dy: 0, card: -1 } : { dx: 0, dy: 0, s: 0 }));
    this.grid = this.grid.map((col, c) => (keep.includes(c) ? col : grid[c])); this.away = false; coins.forEach((x) => this.coins.set(`${x.c}-${x.r}`, x));
    await Promise.all(grid.map(async (col, c) => {
      if (keep.includes(c)) return; await this.wait(c * (grid.length > 6 ? 70 : 125)); if (this.dead) return;
      await this.run(m === 'drop' ? 440 : 360, (u) => col.forEach((_, r) => { const v = Math.max(0, Math.min(1, u * 1.6 - (m === 'drop' ? (n - 1 - r) : r) * (0.6 / n))); this.offs.set(`${c}-${r}`, m === 'drop' ? { dx: 0, dy: -(1 - bounce(v)) * (n + 1) } : m === 'flip' ? { dx: 0, dy: 0, card: -1 + 2 * ease(v) } : { dx: 0, dy: 0, s: v < 1 ? ease(v) * (1 + 0.35 * Math.sin(v * Math.PI)) : 1 }); }));
      col.forEach((_, r) => this.offs.delete(`${c}-${r}`)); this.o.onStop?.(c, col);
    }));
    this.landing = false; this.offs.clear(); this.dirty = true;
  }
  /** What wins stays, every other place turns again. */
  async respin(grid: string[][], keep: Cell[]) {
    const stay = new Set(keep.map(([c, r]) => `${c}-${r}`)); const rest = grid.flatMap((col, c) => col.flatMap((_, r) => (stay.has(`${c}-${r}`) ? [] : [`${c}-${r}`]))); this.clear(); this.rings = keep.map(([c, r]) => ({ c, r, u: 0.55 }));
    await this.run(300, (u) => { this.rings.forEach((x) => { x.u = 0.55 + 0.45 * u; }); rest.forEach((k) => this.offs.set(k, { dx: 0, dy: u * 0.5, s: 1 - ease(u) })); }); this.rings = []; this.grid = grid;
    await this.run(420, (u) => rest.forEach((k, i) => { const v = Math.max(0, Math.min(1, u * 1.6 - (i % 7) * 0.09)); this.offs.set(k, { dx: 0, dy: (1 - bounce(v)) * -0.8, s: 0.3 + 0.7 * v }); })); this.offs.clear(); this.dirty = true;
  }
  /** Two reels change places. */
  async trade(grid: string[][], a: number, b: number) {
    this.clear(); const pa = this.cell(a, 0); const pb = this.cell(b, 0); this.grid = grid; const far = (pb.x - pa.x) / pa.w;
    await this.run(620, (u) => { const v = 1 - (u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2); grid[a].forEach((_, r) => this.offs.set(`${a}-${r}`, { dx: far * v, dy: -Math.sin(v * Math.PI) * 0.35, fly: true, s: 1 + 0.1 * Math.sin(v * Math.PI) })); grid[b].forEach((_, r) => this.offs.set(`${b}-${r}`, { dx: -far * v, dy: Math.sin(v * Math.PI) * 0.35, fly: true })); }); this.offs.clear(); this.dirty = true;
  }
  /** Wilds that stay while the reels turn; reels that are tied together; badges that are there from the start. */
  setStuck(cells: Cell[]) { this.stuck = cells; this.dirty = true; } link(reels: number[]) { this.links = reels; this.dirty = true; } badges(list: { c: number; r: number; x: number }[]) { this.bubbles = list; this.rise = 1; this.dirty = true; }
  private any() { return this.names[Math.floor(Math.random() * this.names.length)]; }
  /** Turns the columns behind the loading screen to see how fast this phone is (Pace.trial). */
  warm(): Promise<void> { return new Promise((ok) => { const m = this.motion; this.motion = 'roll'; this.start(); this.motion = m; this.trying = () => { this.trying = null; this.reel = []; this.dirty = true; ok(); }; }); }
  get turning() { return this.reel.some(Boolean); }

  /** Lands the columns on `grid`, one after the other. `over` = pictures that glide on top meanwhile (walking wilds). */
  async stop(grid: string[][], coins: Coin[] = []) {
    if (this.motion !== 'roll' && this.motion !== 'up') { await this.arrive(grid, coins); return; }
    const gap = 130;
    await Promise.all(grid.map(async (col, c) => {
      if (this.kept.includes(c)) return;
      await this.wait(120 + c * gap); if (this.dead) return;
      const n = col.length; this.grid = this.grid.map((x, i) => (i === c ? col : x)); this.reel[c] = null; coins.filter((x) => x.c === c).forEach((x) => this.coins.set(`${c}-${x.r}`, x));
      this.o.onStop?.(c, col);
      await this.run(300, (u) => { const y = (this.motion === 'up' ? 1 : -1) * (1 - bounce(u)) * n * 0.9; col.forEach((_, r) => this.offs.set(`${c}-${r}`, { dx: 0, dy: y })); });
      col.forEach((_, r) => this.offs.delete(`${c}-${r}`));
    }));
    this.dirty = true;
  }
  /** Other pictures for some symbols from now on. */
  setSwap(swap: Record<string, string>) { if (JSON.stringify(swap) === JSON.stringify(this.swap)) return; this.swap = swap; this.resize(); }
  /** Symbols change where they stand, one after the other. */
  async morph(grid: string[][], cells: Cell[], step = 170, onEach?: () => void) {
    this.clear();
    for (const [c, r] of cells) {
      if (this.dead) return; onEach?.(); const k = `${c}-${r}`; this.rings = [{ c, r, u: 0 }];
      this.grid = this.grid.map((col, i) => (i === c ? col.map((s, j) => (j === r ? grid[c][r] : s)) : col));
      await this.run(step, (u) => { this.offs.set(k, { dx: 0, dy: 0, s: 0.4 + 0.6 * ease(u) }); this.rings.forEach((x) => { x.u = u; }); }); this.offs.delete(k);
    }
    this.rings = []; this.grid = grid; this.dirty = true;
  }
  /** Symbols fly to one place (a magnet) and may vanish in it (a black hole). */
  async suck(cells: Cell[], [tc, tr]: Cell, vanish = true) {
    this.clear(); const to = this.cell(tc, tr);
    const way = cells.filter(([c, r]) => c !== tc || r !== tr).map(([c, r]) => { const p = this.cell(c, r); return { k: `${c}-${r}`, dx: (to.x - p.x) / p.w, dy: (to.y - p.y) / p.h }; });
    await this.run(620, (u) => { const v = u * u; const turn = Math.sin(u * Math.PI) * 0.18; way.forEach((w) => this.offs.set(w.k, { dx: w.dx * v - w.dy * turn, dy: w.dy * v + w.dx * turn, s: vanish ? 1 - 0.92 * v : 1 - 0.3 * v, fly: true })); this.offs.set(`${tc}-${tr}`, { dx: 0, dy: 0, s: 1 + 0.35 * Math.sin(u * Math.PI) }); });
    if (vanish) cells.forEach(([c, r]) => this.offs.set(`${c}-${r}`, { dx: 0, dy: 0, s: 0 })); else this.offs.clear(); this.dirty = true;
  }
  /** Bubbles with a multiplier come up from below and stop on their places. */
  async bubble(list: { c: number; r: number; x: number }[], strike = false) { this.bubbles = list; this.rise = strike ? 1 : 0; if (strike) { this.rings = list.map((b) => ({ c: b.c, r: b.r, u: 0 })); await this.run(420, (u) => this.rings.forEach((x) => { x.u = u; })); this.rings = []; } else await this.run(900, (u) => { this.rise = ease(u); }); this.rise = 1; this.dirty = true; }
  /** A wild over 2 x 2 or 3 x 3 places drops on the board. */
  async dropGiant(giant: { c: number; r: number; size: number; name?: string }) { this.giant = giant; this.giantY = 1; await this.run(420, (u) => { this.giantY = 1 - bounce(u); }); this.giantY = 0; this.dirty = true; }
  /** Beams of light clear whole rows. */
  async sweep(rows: number[]) { this.beams = rows.map((row) => ({ row, u: 0 })); await this.run(340, (u) => this.beams.forEach((b) => { b.u = u; })); this.beams = []; this.dirty = true; }
  /** Bombs go off: a wave of light over the 3 x 3 places around each. */
  async blast(cells: Cell[]) { this.rings = cells.map(([c, r]) => ({ c, r, u: 0 })); await this.run(360, (u) => this.rings.forEach((x) => { x.u = u; })); this.rings = []; this.dirty = true; }
  /** Winners go, the rest falls, `drop[c]` new symbols come in from above. */
  async fall(grid: string[][], drop: number[], gone: Cell[], shatter = false) {
    const out = new Set(gone.map(([c, r]) => `${c}-${r}`)); this.giant = null;
    if (shatter) { this.shards = gone.slice(0, 20).map(([c, r]) => ({ c, r, name: this.grid[c][r] })); this.clear(); out.forEach((k) => this.offs.set(k, { dx: 0, dy: 0, s: 0 })); await this.run(380, (u) => { this.burst = u; }); this.shards = []; }
    else if (![...out].every((k) => this.offs.get(k)?.s === 0)) await this.run(260, (u) => out.forEach((k) => this.offs.set(k, { dx: 0, dy: 0, s: 1 - ease(u) })));
    const from = grid.map((col, c) => { const kept = this.grid[c].map((_, r) => r).filter((r) => !out.has(`${c}-${r}`)); return col.map((_, r) => (r < drop[c] ? r - drop[c] : kept[r - drop[c]])); });
    this.clear(); this.grid = grid; this.offs.clear();
    await this.run(430, (u) => from.forEach((col, c) => col.forEach((was, r) => { if (was !== r) this.offs.set(`${c}-${r}`, { dx: 0, dy: (was - r) * (1 - bounce(u)) }); })));
    this.offs.clear(); this.dirty = true;
  }
  /** A respin in which the wilds glide one column to the left. */
  async walk(grid: string[][], moved: Cell[]) {
    this.clear(); const before = this.grid;
    const stay = new Set(moved.map(([c, r]) => `${c - 1}-${r}`));
    this.grid = grid.map((col, c) => col.map((s, r) => (stay.has(`${c}-${r}`) ? 'WILD' : before[c][r] === 'WILD' ? s : before[c][r])));
    await this.run(420, (u) => stay.forEach((k) => this.offs.set(k, { dx: 1 - ease(u), dy: 0 }))); this.offs.clear();
    const mid = this.grid; // all the other places change
    await this.run(320, (u) => mid.forEach((col, c) => col.forEach((_, r) => { if (!stay.has(`${c}-${r}`)) this.offs.set(`${c}-${r}`, { dx: 0, dy: 0, s: 1 - u }); })));
    this.grid = grid;
    await this.run(340, (u) => grid.forEach((col, c) => col.forEach((_, r) => { if (!stay.has(`${c}-${r}`)) this.offs.set(`${c}-${r}`, { dx: 0, dy: 0, s: ease(u) }); })));
    this.offs.clear(); this.dirty = true;
  }
  /** The coin round begins: only the coins stay on the board. */
  startHold() { this.clear(); this.hold = true; this.dirty = true; }
  async land(coins: Coin[]) {
    await this.wait(520); // the empty places glitter (drawn while something runs)
    coins.forEach((x) => { this.coins.set(`${x.c}-${x.r}`, x); this.grid = this.grid.map((col, c) => (c === x.c ? col.map((s, r) => (r === x.r ? 'SCATTER' : s)) : col)); });
    if (coins.length) await this.run(300, (u) => coins.forEach((x) => this.offs.set(`${x.c}-${x.r}`, { dx: 0, dy: 0, s: 1.5 - 0.5 * ease(u) })));
    coins.forEach((x) => this.offs.delete(`${x.c}-${x.r}`)); this.dirty = true;
  }
  show(wins: WinShown[], more: Cell[] = []) { this.wins = wins; this.winAt = this.clock; this.marked = new Set([...wins.flatMap((w) => w.cells), ...more].map(([c, r]) => `${c}-${r}`)); }

  // ---- drawing --------------------------------------------------------------------------------------------------------
  private tick = (now: number) => {
    if (this.dead) return; this.raf = requestAnimationFrame(this.tick); // asked for first: a frame that fails never stops the board
    const ms = this.last ? now - this.last : 0; const dt = Math.min(0.05, ms / 1000); this.last = now; this.clock += dt;
    if (this.trying) { const what = this.pace.trial(ms); if (what === 'size') { this.resize(); } else if (what === 'done') this.trying(); }
    else if (this.turning || this.anims.length) this.pace.frame(ms); else if (this.pace.settle()) this.resize();
    const list = this.anims; this.anims = []; const ended: Anim[] = [];
    for (const a of list) { a.t += dt; a.draw(Math.min(1, a.t / a.d)); if (a.t >= a.d) ended.push(a); else this.anims.push(a); }
    this.reel.forEach((r) => { if (r) { r.v = Math.min(26, r.v + dt * 120); r.pos += r.v * dt * this.speed; } });
    if (this.o.style === 'drum' && !this.turning && !this.trying) {
      const ph = Math.floor(this.clock * 2.6) % 2; if (ph !== this.phase) { this.phase = ph; this.dirty = true; }
      const still = !this.anims.length && !this.marked.size; if (this.twirl) { if (!still || this.clock - this.twirl.at > 1.2) { this.twirl = null; this.nextTwirl = this.clock + 1.6; } this.dirty = true; }
      else if (still && !this.o.lite && this.clock > this.nextTwirl) this.twirl = { c: Math.floor(Math.random() * this.grid.length), r: Math.floor(Math.random() * this.grid[0].length), at: this.clock };
    } else if (this.twirl) { this.twirl = null; this.dirty = true; }
    // While columns turn, only the columns that move are drawn again; everything else draws the whole board.
    const spinOnly = this.turning && !this.marked.size && !this.rings.length && !this.hold && !this.dirty; this.half = !this.half;
    if (spinOnly) {
      const now2 = this.grid.map((_, c) => !!this.reel[c]); this.offs.forEach((_, k) => { now2[Number(k.slice(0, k.indexOf('-')))] = true; });
      this.draw(now2.map((x, c) => x || !!this.active[c])); this.active = now2;
    } else if (list.length || this.turning || this.dirty || (this.marked.size && this.half)) { this.dirty = false; this.active = this.grid.map(() => true); this.draw(); }
    ended.forEach((a) => a.done());
  };

  private back() {
    const { g } = this; const b = this.o.color[1]; const a = panelOf(this.o.color[0], b); const hs = this.grid.map((x) => x.length); const line = mix(a, '#ffe9a8', 0.55); const u = this.H / 100;
    if (this.o.style === 'drum') return this.machine();
    if (this.o.look?.stuff) return this.fabric(this.o.look.stuff);
    const st = this.o.style; const box = (x: number, y: number, w: number, h: number, r: number, fill: string | CanvasGradient, stroke?: string, lw = u * 0.5) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fillStyle = fill; g.fill(); if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); } };
    const cols = hs.map((h, c) => { const p = this.cell(c, 0); return { x: p.x, y: p.y, w: p.w, h: p.h * h }; });
    const x0 = cols[0].x; const x1 = cols[cols.length - 1].x + cols[0].w; const y0 = Math.min(...cols.map((c) => c.y)); const y1 = Math.max(...cols.map((c) => c.y + c.h)); const m = u * 1.7;
    const dark = g.createLinearGradient(0, y0, 0, y1); dark.addColorStop(0, `${mix(b, a, 0.75)}ee`); dark.addColorStop(0.5, `${mix(b, a, 0.5)}ee`); dark.addColorStop(1, `${mix(b, a, 0.7)}ee`);
    if (st === 'steps') { // one outline that follows the columns
      g.beginPath(); cols.forEach((c, i) => { g.lineTo(i ? c.x - u * 0.6 : c.x - m, c.y - m); g.lineTo(c.x + c.w + (i === cols.length - 1 ? m : u * 0.6), c.y - m); });
      [...cols].reverse().forEach((c, i) => { g.lineTo(c.x + c.w + (i ? u * 0.6 : m), c.y + c.h + m); g.lineTo(c.x - (i === cols.length - 1 ? m : u * 0.6), c.y + c.h + m); });
      g.closePath(); g.lineJoin = 'round'; g.fillStyle = dark; g.strokeStyle = mix(a, '#000000', 0.35); g.lineWidth = u * 2.4; g.stroke(); g.fill(); g.strokeStyle = line; g.lineWidth = u * 0.8; g.stroke();
    } else if (st !== 'pillars' && st !== 'windows') {
      box(x0 - m, y0 - m, x1 - x0 + 2 * m, y1 - y0 + 2 * m, st === 'stone' || st === 'vault' ? u * 1.2 : u * 4, dark, line, u * (st === 'glass' ? 0.4 : st === 'candy' ? 1.7 : 0.9));
      if (st === 'vault') for (let x = x0; x <= x1 + 1; x += (x1 - x0) / 10) for (const y of [y0 - m, y1 + m]) { g.beginPath(); g.arc(x, y, u * 0.95, 0, 7); g.fillStyle = mix(line, '#000000', 0.25); g.fill(); g.strokeStyle = '#0008'; g.lineWidth = u * 0.3; g.stroke(); }
    }
    cols.forEach((c, i) => {
      const lit = g.createLinearGradient(c.x, 0, c.x + c.w, 0); const own = this.o.split && i > 2 ? '#2f5fe0' : a; const edge = mix(b, own, 0.5); const mid = mix(own, '#ffffff', 0.2); lit.addColorStop(0, `${edge}e8`); lit.addColorStop(0.5, `${mid}e8`); lit.addColorStop(1, `${edge}e8`);
      if (st === 'cells' || st === 'candy' || st === 'vault' || st === 'stone' || this.hold) { for (let r = 0; r < hs[i]; r += 1) { const p = this.cell(i, r); const q = u * 0.35; box(p.x + q, p.y + q, p.w - 2 * q, p.h - 2 * q, st === 'cells' ? u * 1.8 : st === 'candy' ? u * 2.6 : u * 0.7, st === 'candy' ? ((i + r) % 2 ? `${mix(a, '#ffffff', 0.45)}99` : `${mix(a, '#ffffff', 0.12)}b0`) : (i + r) % 2 ? `${mix(a, '#ffffff', 0.2)}b8` : `${mix(b, a, 0.72)}b8`, st === 'cells' || st === 'candy' ? undefined : `${line}55`, u * 0.25); } return; }
      box(c.x, c.y, c.w, c.h, st === 'windows' ? u * 5 : u * 1.6, lit, st === 'glass' || st === 'steps' ? `${line}66` : line, u * (st === 'windows' ? 1.5 : st === 'pillars' ? 0.7 : 0.35));
      if (st === 'tall') for (let r = 1; r < hs[i]; r += 1) { const p = this.cell(i, r); g.fillStyle = `${line}44`; g.fillRect(p.x + u, p.y - u * 0.12, p.w - 2 * u, u * 0.24); }
      if (st === 'gauge' || st === 'frames') { g.fillStyle = `${line}22`; g.fillRect(c.x, c.y + c.h / 2 - c.h / hs[i] / 2, c.w, c.h / hs[i]); }
    });
    return cols;
  }

  /** The board made of the stuff of the game (slotLooks.ts): wood, ice, cards on a table, a shop shelf... Drawn once per size. */
  private fabric(stuff: NonNullable<Look['stuff']>) {
    const { g } = this; const b = this.o.color[1]; const a = ['velvet', 'metal', 'light'].includes(stuff) ? panelOf(this.o.color[0], b) : this.o.color[0]; const u = this.H / 100; const hs = this.grid.map((x) => x.length); const cols = hs.map((h, c) => { const p = this.cell(c, 0); return { x: p.x, y: p.y, w: p.w, h: p.h * h }; });
    const rr = (x: number, y: number, w: number, h: number, r: number) => { g.beginPath(); g.roundRect(x, y, w, h, r); }; const down = (y: number, h: number, stops: string[]) => { const l = g.createLinearGradient(0, y, 0, y + h); stops.forEach((c, i) => l.addColorStop(i / (stops.length - 1), c)); return l; }; const across = (x: number, w: number, stops: string[]) => { const l = g.createLinearGradient(x, 0, x + w, 0); stops.forEach((c, i) => l.addColorStop(i / (stops.length - 1), c)); return l; };
    const shadow = (on: boolean, blur = 2.4) => { g.shadowColor = on ? 'rgba(10,4,30,.55)' : 'transparent'; g.shadowBlur = on ? u * blur : 0; g.shadowOffsetY = on ? u * 0.8 : 0; }; const cells = (fn: (x: number, y: number, w: number, h: number, c: number, r: number) => void) => hs.forEach((n, c) => { for (let r = 0; r < n; r += 1) { const p = this.cell(c, r); fn(p.x, p.y, p.w, p.h, c, r); } });
    const seed = (n: number) => { const v = Math.sin(n * 91.7) * 43758.5; return v - Math.floor(v); }; const x0 = cols[0].x; const x1 = cols[cols.length - 1].x + cols[0].w; const y0 = Math.min(...cols.map((c) => c.y)); const y1 = Math.max(...cols.map((c) => c.y + c.h)); const HUES = ['#ff4f6d', '#ff9a2e', '#ffd23f', '#37c871', '#2fb4e8', '#7a63f0', '#e858c0', '#ff6a4a', '#22c1b0'];
    const posts = (fill: (c: { x: number; y: number; w: number; h: number }, i: number) => string | CanvasGradient, r: number, line?: string, lw = 0.6, m = 0.8) => cols.forEach((c, i) => { shadow(true); rr(c.x - u * m * 0.4, c.y - u * m, c.w + u * m * 0.8, c.h + 2 * u * m, r * u); g.fillStyle = fill(c, i); g.fill(); shadow(false); if (line) { g.strokeStyle = line; g.lineWidth = lw * u; g.stroke(); } });
    if (stuff === 'wood') {
      posts((c) => across(c.x, c.w, ['#6b3a14', '#b0702f', '#8f5320', '#c07f3a', '#7a4518']), 1, '#3f1f08', 0.7, 1.4); cols.forEach((c, i) => { g.save(); rr(c.x, c.y, c.w, c.h, u); g.clip(); for (let k = 0; k < 9; k += 1) { const x = c.x + c.w * (0.06 + 0.11 * k + 0.03 * seed(i * 9 + k)); g.strokeStyle = k % 3 ? 'rgba(70,30,6,.28)' : 'rgba(255,214,150,.2)'; g.lineWidth = u * (0.2 + 0.3 * seed(i + k * 3)); g.beginPath(); g.moveTo(x, c.y); g.bezierCurveTo(x + u * 2 * seed(k), c.y + c.h * 0.3, x - u * 2 * seed(k + 4), c.y + c.h * 0.7, x + u, c.y + c.h); g.stroke(); } g.restore(); for (const y of [c.y + u * 1.2, c.y + c.h - u * 1.2]) for (const x of [c.x + u * 2, c.x + c.w - u * 2]) { g.fillStyle = '#e9c37a'; g.beginPath(); g.arc(x, y, u * 0.6, 0, 7); g.fill(); } });
    } else if (stuff === 'stone2') {
      cells((x, y, w, h, c, r) => { const q = u * 0.35; const t = seed(c * 5 + r * 11) * 0.16; shadow(true, 1.2); rr(x + q, y + q, w - 2 * q, h - 2 * q, u * 0.8); g.fillStyle = down(y, h, [mix(mix('#e8d3a8', a, 0.38 + t), '#ffffff', 0.12), mix('#c9ab78', a, 0.45 + t), mix('#8a6a40', a, 0.45)]); g.fill(); shadow(false); g.strokeStyle = 'rgba(255,246,214,.55)'; g.lineWidth = u * 0.35; g.beginPath(); g.moveTo(x + q * 3, y + h - q * 4); g.lineTo(x + q * 3, y + q * 3); g.lineTo(x + w - q * 4, y + q * 3); g.stroke(); g.strokeStyle = 'rgba(60,30,8,.45)'; g.beginPath(); g.moveTo(x + q * 4, y + h - q * 3); g.lineTo(x + w - q * 3, y + h - q * 3); g.lineTo(x + w - q * 3, y + q * 4); g.stroke(); });
    } else if (stuff === 'ice') {
      posts((c) => across(c.x, c.w, ['rgba(210,244,255,.92)', 'rgba(255,255,255,.7)', 'rgba(150,216,245,.72)', 'rgba(240,252,255,.9)']), 2.4, '#ffffff', 0.8, 1); cols.forEach((c, i) => { for (let k = 0; k < 7; k += 1) { const x = c.x + (c.w * (k + 0.5)) / 7; const l = u * (1.5 + 3.6 * seed(i * 7 + k)); g.fillStyle = 'rgba(255,255,255,.95)'; g.beginPath(); g.moveTo(x - u * 1.1, c.y - u * 0.9); g.lineTo(x + u * 1.1, c.y - u * 0.9); g.lineTo(x, c.y + l); g.fill(); } });
    } else if (stuff === 'neon') {
      posts(() => mix(b, '#05020f', 0.45), 2.6, undefined, 0, 0.8); cols.forEach((c, i) => { const h = HUES[(i * 2 + 4) % HUES.length]; for (const [lw, al] of [[3.4, 0.16], [1.9, 0.3], [0.7, 1]]) { g.globalAlpha = al; g.strokeStyle = h; g.lineWidth = lw * u; rr(c.x + u * 0.5, c.y - u * 0.3, c.w - u, c.h + u * 0.6, u * 2.4); g.stroke(); } g.globalAlpha = 1; g.strokeStyle = '#ffffffcc'; g.lineWidth = u * 0.22; g.stroke(); });
    } else if (stuff === 'discs' || stuff === 'bubble') {
      cells((x, y, w, h, c, r) => { const R = Math.min(w, h) * 0.485; const cx = x + w / 2; const cy = y + h / 2; const f = g.createRadialGradient(cx - R * 0.3, cy - R * 0.4, R * 0.1, cx, cy, R); if (stuff === 'bubble') { f.addColorStop(0, 'rgba(255,255,255,.75)'); f.addColorStop(0.55, `${mix(a, '#ffffff', 0.45)}99`); f.addColorStop(1, `${mix(a, '#ffffff', 0.1)}cc`); } else { f.addColorStop(0, '#ffffff'); f.addColorStop(1, mix(HUES[(c + r * 2) % HUES.length], '#ffffff', 0.45)); } shadow(true, 1.6); g.fillStyle = f; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill(); shadow(false); g.strokeStyle = stuff === 'bubble' ? 'rgba(255,255,255,.9)' : '#fff3c4'; g.lineWidth = u * 0.45; g.stroke(); if (stuff === 'bubble') { g.fillStyle = 'rgba(255,255,255,.9)'; g.beginPath(); g.ellipse(cx - R * 0.45, cy - R * 0.55, R * 0.2, R * 0.11, -0.7, 0, 7); g.fill(); } });
    } else if (stuff === 'cards') {
      cells((x, y, w, h, c, r) => { const z = Math.min(w * 0.96, h * 1.05); const hh = h * 0.95; g.save(); g.translate(x + w / 2, y + h / 2); g.rotate((seed(c * 3 + r * 7) - 0.5) * 0.07); shadow(true, 1.8); rr(-z / 2, -hh / 2, z, hh, u * 1.8); g.fillStyle = down(-hh / 2, hh, ['#ffffff', '#fff4e2']); g.fill(); shadow(false); g.strokeStyle = mix(a, '#ffffff', 0.15); g.lineWidth = u * 0.55; rr(-z / 2 + u * 0.8, -hh / 2 + u * 0.8, z - u * 1.6, hh - u * 1.6, u * 1.2); g.stroke(); g.restore(); });
    } else if (stuff === 'shelf') {
      shadow(true); rr(x0 - u * 2, y0 - u * 2, x1 - x0 + 4 * u, y1 - y0 + 4 * u, u * 1.4); g.fillStyle = down(y0, y1 - y0, [mix(b, a, 0.35), mix(b, a, 0.6)]); g.fill(); shadow(false); g.strokeStyle = '#8a5426'; g.lineWidth = u * 2; g.stroke(); const rows = Math.max(...hs); for (let r = 0; r < rows; r += 1) { const p = this.cell(0, r); const y = p.y + p.h - u * 0.9; g.fillStyle = 'rgba(255,240,200,.13)'; g.fillRect(x0 - u, p.y + u * 0.3, x1 - x0 + 2 * u, p.h * 0.35); g.fillStyle = down(y, u * 2.2, ['#f0c68a', '#b87638', '#6b3a14']); rr(x0 - u * 2.6, y, x1 - x0 + 5.2 * u, u * 2.1, u * 0.5); g.fill(); g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(x0 - u, y + u * 2.1, x1 - x0 + 2 * u, u * 0.9); }
    } else if (stuff === 'hex') {
      cells((x, y, w, h, c, r) => { const cx = x + w / 2; const cy = y + h / 2; const R = Math.min(w / 1.74, h / 1.9) * 1.02; g.beginPath(); for (let i = 0; i < 6; i += 1) { const t = (i * Math.PI) / 3 + Math.PI / 6; g.lineTo(cx + Math.cos(t) * R, cy + Math.sin(t) * R); } g.closePath(); g.fillStyle = down(cy - R, 2 * R, [mix((c + r) % 2 ? '#ffd35a' : a, '#ffffff', 0.45), mix((c + r) % 2 ? '#f0a020' : a, '#ffffff', 0.05)]); shadow(true, 1); g.fill(); shadow(false); g.strokeStyle = '#fff3c0'; g.lineWidth = u * 0.4; g.stroke(); });
    } else if (stuff === 'paper') {
      cols.forEach((c, i) => { g.save(); g.translate(c.x + c.w / 2, c.y + c.h / 2); g.rotate((seed(i + 2) - 0.5) * 0.02); shadow(true); g.beginPath(); const W = c.w * 0.985; const H = c.h + u * 2; g.moveTo(-W / 2, -H / 2); for (let k = 0; k <= 12; k += 1) g.lineTo(-W / 2 + (W * k) / 12, -H / 2 + (seed(i * 13 + k) - 0.5) * u * 1.3); for (let k = 0; k <= 12; k += 1) g.lineTo(W / 2 - (W * k) / 12, H / 2 + (seed(i * 17 + k) - 0.5) * u * 1.3); g.closePath(); g.fillStyle = across(-W / 2, W, ['#d9b678', '#f7e6bd', '#fbf0d2', '#ecd09a', '#c99f5c']); g.fill(); shadow(false); g.strokeStyle = 'rgba(130,80,24,.55)'; g.lineWidth = u * 0.35; g.stroke(); g.restore(); });
    } else if (stuff === 'light') {
      shadow(true); rr(x0 - u * 2.2, y0 - u * 2.2, x1 - x0 + 4.4 * u, y1 - y0 + 4.4 * u, u * 4); g.fillStyle = down(y0, y1 - y0, [mix(a, '#ffffff', 0.35), a]); g.fill(); shadow(false); posts((c) => across(c.x, c.w, ['#e6dcf2', '#ffffff', '#ffffff', '#e6dcf2']), 2.4, mix(a, '#ffffff', 0.4), 0.5, 0);
    } else if (stuff === 'rainbow') {
      posts((c, i) => across(c.x, c.w, [mix(HUES[i % HUES.length], '#000000', 0.12), mix(HUES[i % HUES.length], '#ffffff', 0.35), mix(HUES[i % HUES.length], '#000000', 0.12)]), 3, '#ffffff', 0.9, 0.9);
    } else if (stuff === 'clear') {
      cols.forEach((c) => { const l = down(c.y - u * 3, c.h + 6 * u, [`${mix(a, '#ffffff', 0.5)}00`, `${mix(b, a, 0.55)}c4`, `${mix(b, a, 0.55)}c4`, `${mix(a, '#ffffff', 0.5)}00`]); g.fillStyle = l; g.fillRect(c.x + u * 0.2, c.y - u * 3, c.w - u * 0.4, c.h + 6 * u); }); cells((x, y, w, h) => { const f = g.createRadialGradient(x + w / 2, y + h / 2, 0, x + w / 2, y + h / 2, Math.min(w, h) * 0.55); f.addColorStop(0, 'rgba(255,255,255,.42)'); f.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = f; g.fillRect(x, y, w, h); });
    } else if (stuff === 'metal') {
      shadow(true); rr(x0 - u * 2.4, y0 - u * 2.4, x1 - x0 + 4.8 * u, y1 - y0 + 4.8 * u, u * 1.4); g.fillStyle = down(y0, y1 - y0, ['#eef2f7', '#8d99aa', '#cfd7e2', '#6f7b8c']); g.fill(); shadow(false); cells((x, y, w, h) => { const q = u * 0.5; rr(x + q, y + q, w - 2 * q, h - 2 * q, u); g.fillStyle = down(y, h, [mix(a, '#ffffff', 0.25), mix(b, a, 0.55)]); g.fill(); g.strokeStyle = '#f4f7fb'; g.lineWidth = u * 0.4; g.stroke(); }); for (let i = 0; i <= 12; i += 1) for (const y of [y0 - u * 1.2, y1 + u * 1.2]) { g.fillStyle = '#4e5968'; g.beginPath(); g.arc(x0 + ((x1 - x0) * i) / 12, y, u * 0.55, 0, 7); g.fill(); }
    } else if (stuff === 'velvet') {
      posts((c) => across(c.x, c.w, [mix(a, '#000000', 0.35), mix(a, '#ffffff', 0.12), mix(a, '#000000', 0.2), mix(a, '#ffffff', 0.16), mix(a, '#000000', 0.35)]), 1.2, '#ffd97a', 1, 1.2); cols.forEach((c) => { const n = 5; for (let k = 0; k < n; k += 1) { const w = (c.w + u) / n; const x = c.x - u * 0.5 + w * (k + 0.5); g.fillStyle = k % 2 ? '#ffd97a' : '#e0a030'; g.beginPath(); g.arc(x, c.y - u * 1.1, w / 2, 0, Math.PI); g.fill(); } });
    } else posts((c) => across(c.x, c.w, [mix(b, a, 0.5), mix(a, '#ffffff', 0.2), mix(b, a, 0.5)]), 8, '#fff1bd', 0.9, 1);
    return cols;
  }
  /** The cabinet of the 3D machine: a body with depth, a golden frame, lamps that run around it, white round reels. */
  private machine() {
    const { g } = this; const [a, b] = this.o.color; const u = Math.min(this.H, this.W) / 100; const n = this.grid.length; const { R, mid, w } = this.drum; const top = mid - R * this.drum.sin; const h = 2 * (mid - top); const x0 = this.cell(0, 0).x; const x1 = this.cell(n - 1, 0).x + w;
    const plate = (d: number, r: number, stops: [number, string][], dx = 0, dy = 0) => { const l = g.createLinearGradient(0, top - d, 0, top + h + d); stops.forEach(([o, c]) => l.addColorStop(o, c)); g.fillStyle = l; g.beginPath(); g.roundRect(x0 - d + dx, top - d + dy, x1 - x0 + 2 * d, h + 2 * d, r); g.fill(); };
    const gold: [number, string][] = [[0, '#fff6c9'], [0.12, '#ffd34f'], [0.4, '#c67c14'], [0.52, '#ffe794'], [0.8, '#d08a1c'], [1, '#8a4d08']];
    for (let i = 6; i > 0; i -= 1) plate(7.4 * u, 5 * u, [[0, mix(b, a, 0.35)], [1, mix(b, '#000000', 0.35)]], 0, i * 0.18 * u); // its depth
    plate(7.4 * u, 5 * u, gold); plate(6.7 * u, 4.5 * u, [[0, mix(a, '#ffffff', 0.45)], [0.1, a], [0.55, mix(a, b, 0.45)], [1, mix(a, b, 0.2)]]);
    plate(2.2 * u, 2.4 * u, gold); plate(1.3 * u, 1.8 * u, [[0, '#12042a'], [1, '#2c0d52']]);
    // the lamps: every second one is lit, and they change places
    const d = 4.45 * u; const L = x0 - d; const T = top - d; const wide = x1 - x0 + 2 * d; const high = h + 2 * d; const lamp = (x: number, y: number, on: boolean) => {
      if (on) { const f = g.createRadialGradient(x, y, 0, x, y, 3 * u); f.addColorStop(0, 'rgba(255,250,200,.95)'); f.addColorStop(0.4, 'rgba(255,225,120,.55)'); f.addColorStop(1, 'rgba(255,200,80,0)'); g.fillStyle = f; g.beginPath(); g.arc(x, y, 3 * u, 0, 7); g.fill(); }
      g.fillStyle = on ? '#fffbe0' : mix(a, '#ffe9a8', 0.5); g.beginPath(); g.arc(x, y, 1.05 * u, 0, 7); g.fill(); g.strokeStyle = 'rgba(70,20,10,.45)'; g.lineWidth = 0.25 * u; g.stroke(); };
    const nx = Math.max(4, Math.round(wide / (5.2 * u))); const ny = Math.max(4, Math.round(high / (5.2 * u))); let k = 0;
    for (let i = 0; i < nx; i += 1) lamp(L + (wide * i) / nx, T, (k++ + this.phase) % 2 === 0); for (let i = 0; i < ny; i += 1) lamp(L + wide, T + (high * i) / ny, (k++ + this.phase) % 2 === 0);
    for (let i = 0; i < nx; i += 1) lamp(L + wide - (wide * i) / nx, T + high, (k++ + this.phase) % 2 === 0); for (let i = 0; i < ny; i += 1) lamp(L, T + high - (high * i) / ny, (k++ + this.phase) % 2 === 0);
    return this.grid.map((_, c) => { const x = this.cell(c, 0).x; const l = g.createLinearGradient(x, 0, x + w, 0); [[0, '#b9a9d6'], [0.07, '#f3ecff'], [0.5, '#ffffff'], [0.93, '#f3ecff'], [1, '#b9a9d6']].forEach(([o, c1]) => l.addColorStop(o as number, c1 as string)); g.fillStyle = l; g.fillRect(x, top, w, h); return { x, y: top, w, h }; });
  }

  private symbol(name: string, x: number, y: number, w: number, h: number, s = 1, alpha = 1, kind: 'plain' | 'turn' = 'plain') {
    if (s <= 0.02) return; const { g } = this; const z = this.sizeOf(w, h); const pic = this.sprite(name, z, kind === 'plain' && this.coins.size ? 'bare' : kind); if (!pic) return;
    const pw = pic.width * s; const ph = pic.height * s * (this.o.style === 'drum' ? Math.min(1, h / this.drum.row) : 1); g.globalAlpha = alpha; g.drawImage(pic, x + (w - pw) / 2, y + (h - ph) / 2, pw, ph); g.globalAlpha = 1;
  }
  /** A symbol with a body: seen a little from the side by the place of its reel, or turning round (`turn` = its angle). */
  private solid(name: string, c: number, p: { x: number; y: number; w: number; h: number }, s = 1, turn: number | null = null, alpha = 1) {
    const { g } = this; const z = this.sizeOf(p.w, p.h); const front = this.sprite(name, z, 'plain'); if (!front) return; const flat = Math.min(1, p.h / this.drum.row);
    const paint = (q: CanvasRenderingContext2D, cx: number, cy: number, a: number, size: number, high: number) => {
      const side = this.sprite(name, z, 'side')!; const co = Math.max(0.03, Math.abs(Math.cos(a))); const deep = size * 0.17 * Math.sin(a) * (Math.cos(a) < 0 ? -1 : 1); const w = size * co; const n = this.o.lite ? 5 : 9;
      for (let i = 0; i < n; i += 1) q.drawImage(side, cx - w / 2 - deep * (0.5 - i / n), cy - high / 2, w, high);
      q.drawImage(front, cx - w / 2 + deep * 0.5, cy - high / 2, w, high);
    };
    const cx = p.x + p.w / 2; const cy = p.y + p.h / 2; g.globalAlpha = alpha;
    if (turn !== null) paint(g, cx, cy, turn, z * s, z * s * flat);
    else { // standing still: drawn once per reel
      const tilt = ((this.grid.length - 1) / 2 - c) * (this.grid.length > 3 ? 0.17 : 0.3); const key = `solid|${name}|${z}|${c}`; let pic = this.ready.get(key);
      if (!pic) { pic = makeCanvas(z * 1.2, z); paint(pic.getContext('2d')!, z * 0.6, z / 2, tilt, z, z); this.ready.set(key, pic); }
      g.drawImage(pic, cx - z * 0.6 * s, cy - (z * s * flat) / 2, z * 1.2 * s, z * s * flat);
    }
    g.globalAlpha = 1;
  }
  private shine(name: string, x: number, y: number, w: number, h: number, s: number, alpha: number) {
    const pic = this.sprite(name, this.sizeOf(w, h), 'glow'); if (!pic) return; const { g } = this; const pw = pic.width * s; g.globalAlpha = alpha; g.drawImage(pic, x + (w - pw) / 2, y + (h - pw) / 2, pw, pw); g.globalAlpha = 1;
  }
  private coinLabel(k: string, x: number, y: number, w: number, h: number, s: number) {
    const coin = this.coins.get(k); if (!coin) return; const { g } = this; const full = Math.min(w, h); const text = this.o.coinText(coin); const key = `${coin.jackpot ? 'j' : ''}${text}|${Math.round(full)}`;
    let pic = this.labels.get(key);
    if (!pic) {
      pic = makeCanvas(full * 1.7, full * 0.5); const q = pic.getContext('2d')!; q.font = `900 ${Math.min(full * 0.3, (full * 1.5) / text.length)}px system-ui, sans-serif`; q.textAlign = 'center'; q.textBaseline = 'middle'; q.lineJoin = 'round'; q.strokeStyle = coin.jackpot ? '#5a0612' : '#2a1200'; q.lineWidth = full * 0.07;
      q.strokeText(text, pic.width / 2, pic.height / 2); q.fillStyle = coin.jackpot ? '#fff' : '#ffe58a'; q.fillText(text, pic.width / 2, pic.height / 2); if (this.labels.size > 120) this.labels.clear(); this.labels.set(key, pic);
    }
    g.drawImage(pic, x + (w - pic.width * s) / 2, y + h * 0.54 - (pic.height * s) / 2, pic.width * s, pic.height * s);
  }

  private draw(only?: boolean[]) {
    const { g } = this; g.setTransform(1, 0, 0, 1, 0, 0);
    this.cell(0, 0); const drum = this.o.style === 'drum'; const key = `${this.geo.key}|${this.hold}|${this.phase}`; const kept = this.plates.get(key); if (kept && this.plate?.key !== key) { this.plate = { key, pic: kept }; only = undefined; }
    if (this.plate?.key !== key) { const pic = makeCanvas(this.W, this.H); const screen = this.g; this.g = pic.getContext('2d')!; this.back(); this.g = screen; this.plate = { key, pic }; if (drum) this.plates.set(key, pic); only = undefined; }
    if (!only) { g.clearRect(0, 0, this.W, this.H); g.drawImage(this.plate.pic, 0, 0); }
    const cols = this.geo.hs.map((n, c) => { const p = this.cell(c, 0); return { x: p.x, y: p.y, w: p.w, h: drum ? this.drum.R * 2 * this.drum.sin : p.h * n }; }); const any = this.marked.size > 0 && !this.turning; const t = this.clock - this.winAt; const u = this.H / 100;
    cols.forEach((box, c) => {
      if (only) { if (!only[c]) return; const x = Math.floor(box.x); const y = Math.floor(box.y); const w = Math.ceil(box.w) + 1; const h = Math.min(this.H - y, Math.ceil(box.h) + 1); g.clearRect(x, y, w, h); g.drawImage(this.plate!.pic, x, y, w, h, x, y, w, h); }
      g.save(); g.beginPath(); g.rect(box.x, box.y, box.w, box.h); g.clip();
      const turn = this.reel[c];
      if (turn) {
        const n = turn.strip.length; const base = turn.pos;
        for (let i = -1; i <= this.grid[c].length; i += 1) { const row = Math.floor(base) - i; const q = this.roll(c, this.motion === 'up' ? this.grid[c].length - 1 - i - (base % 1) : i + (base % 1)); const name = turn.strip[((n - 1 - row) % n + n) % n]; this.symbol(name, q.x, q.y, q.w, q.h, 1, 1, 'turn'); }
      } else this.grid[c].forEach((s, r) => {
        const k = `${c}-${r}`; const p = this.cell(c, r);
        if (this.hold && !this.coins.has(k)) { if (this.anims.length) { const v = (this.clock * 2.4 + c * 0.37 + r * 0.61) % 1; g.fillStyle = `rgba(255,226,150,${0.16 * (1 - v)})`; g.fillRect(p.x, p.y + p.h * v - p.h * 0.2, p.w, p.h * 0.3); } return; }
        if (this.marked.has(k) && any) return; // winners are drawn last
        const o = this.offs.get(k); if (this.away && !this.kept.includes(c)) { if (this.motion === 'flip') this.cardBack(p, 1); return; } if (o?.card !== undefined) { this.card(s, k, p, o.card); return; } if (o?.dx || o?.fly || this.underGiant(c, r)) return;
        if (drum) { const q = o?.dy ? this.roll(c, r + o.dy) : p; const tw = this.twirl; if (tw?.c === c && tw.r === r) this.solid(s, c, q, 1 + 0.12 * Math.sin((this.clock - tw.at) / 1.2 * Math.PI), Math.PI * 2 * ease((this.clock - tw.at) / 1.2)); else this.solid(s, c, q, 1, null, any ? 0.5 : 1); return; }
        this.symbol(s, p.x, p.y + (o?.dy ?? 0) * p.h, p.w, p.h, o?.s ?? 1, any ? 0.66 : 1); this.coinLabel(k, p.x, p.y + (o?.dy ?? 0) * p.h, p.w, p.h, o?.s ?? 1);
      });
      const land = drum && !turn ? this.offs.get(`${c}-0`)?.dy ?? 0 : 0;
      if (land < 0) for (let j = 0; j < this.grid[c].length; j += 1) { const v = this.grid[c].length + j + land; if (v > this.grid[c].length + 0.4) break; const q = this.roll(c, v); this.symbol(this.names[(c * 3 + j * 2) % this.names.length], q.x, q.y, q.w, q.h); } // the reel is round: something always leaves below
      if (drum) { // the light on the round reel: it turns away at the top and at the bottom
        if (!this.shade) { this.shade = makeCanvas(box.w, box.h); const q = this.shade.getContext('2d')!; const l = q.createLinearGradient(0, 0, 0, box.h); [[0, 'rgba(24,6,60,.82)'], [0.1, 'rgba(24,6,60,.42)'], [0.24, 'rgba(24,6,60,.08)'], [0.36, 'rgba(255,255,255,.16)'], [0.46, 'rgba(255,255,255,0)'], [0.76, 'rgba(24,6,60,.08)'], [0.9, 'rgba(24,6,60,.42)'], [1, 'rgba(24,6,60,.82)']].forEach(([o, c1]) => l.addColorStop(o as number, c1 as string)); q.fillStyle = l; q.fillRect(0, 0, box.w + 1, box.h + 1); }
        g.drawImage(this.shade, box.x, box.y, box.w, box.h);
      }
      g.restore();
    });
    this.offs.forEach((o, k) => { if (!o.fly) return; const [c, r] = k.split('-').map(Number); const p = this.cell(c, r); this.symbol(this.grid[c][r], p.x + o.dx * p.w, p.y + o.dy * p.h, p.w, p.h, o.s ?? 1); });
    this.offs.forEach((o, k) => { if (!o.dx || o.fly) return; const [c, r] = k.split('-').map(Number); const p = this.cell(c, r); const y = p.y - Math.sin(o.dx * Math.PI) * p.h * 0.12; this.shine(this.grid[c][r], p.x + o.dx * p.w, y, p.w, p.h, 1.08, 0.9); this.symbol(this.grid[c][r], p.x + o.dx * p.w, y, p.w, p.h, 1.08); });
    this.rings.forEach((x) => { const p = this.cell(x.c, x.r); const cx = p.x + p.w / 2; const cy = p.y + p.h / 2; const R = Math.max(p.w, p.h) * 1.7 * ease(x.u) + 1; const f = g.createRadialGradient(cx, cy, 0, cx, cy, R); f.addColorStop(0, `rgba(255,255,255,${0.9 * (1 - x.u)})`); f.addColorStop(0.55, `rgba(255,190,60,${0.75 * (1 - x.u)})`); f.addColorStop(1, 'rgba(255,90,20,0)'); g.fillStyle = f; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill(); g.strokeStyle = `rgba(255,255,255,${1 - x.u})`; g.lineWidth = u * 0.8; g.beginPath(); g.arc(cx, cy, R * 0.9, 0, 7); g.stroke(); });
    // glass: every piece flies apart in four parts
    this.shards.forEach((x) => { const p = this.cell(x.c, x.r); const pic = this.sprite(x.name, this.sizeOf(p.w, p.h), 'plain'); if (!pic) return; const v = this.burst; const q = pic.width / 2; g.globalAlpha = 1 - v; for (let i = 0; i < 4; i += 1) { const a = i % 2; const b = i > 1 ? 1 : 0; g.drawImage(pic, a * q, b * q, q, q, p.x + (p.w - pic.width) / 2 + a * q + (a ? 1 : -1) * v * p.w * 0.45, p.y + (p.h - pic.height) / 2 + b * q + (b ? 0.5 : -0.35) * v * p.h + v * v * p.h * 0.7, q * (1 - v * 0.35), q * (1 - v * 0.35)); } g.globalAlpha = 1; });
    this.beams.forEach((b) => { const a = this.cell(0, b.row); const z = this.cell(this.grid.length - 1, b.row); const h = a.h * (1 - b.u) * 0.9; g.fillStyle = `rgba(255,246,200,${1 - b.u * 0.6})`; g.fillRect(a.x, a.y + (a.h - h) / 2, (z.x + z.w - a.x) * Math.min(1, b.u * 2.5), h); });
    this.drawTop(); if (!any) return;
    const lines = this.wins.filter((w) => w.line !== undefined); const shown = lines.length > 1 && t > 1.2 ? [lines[Math.floor((t - 1.2) / 0.9) % lines.length]] : lines;
    shown.forEach((w) => {
      const pts = [...w.cells].sort((a, b) => a[0] - b[0]).map(([c, r]) => { const p = this.cell(c, r); return [p.x + p.w / 2, p.y + p.h / 2]; }); const col = LINE[(w.line ?? 0) % LINE.length];
      g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = col; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      for (const [lw, a] of [[4.4, 0.16], [2.4, 0.3], [0.9, 1]]) { g.lineWidth = u * lw; g.globalAlpha = a; g.stroke(); } g.restore();
    });
    const beat = 0.5 + 0.5 * Math.sin(t * 7);
    this.marked.forEach((k) => { const [c, r] = k.split('-').map(Number); const p = this.cell(c, r); const s = this.grid[c]?.[r]; const o = this.offs.get(k); if (!s) return; const z = (o?.s ?? 1) * (1 + 0.06 * beat); const q = u * 0.4;
      g.strokeStyle = `rgba(255,224,130,${0.55 + 0.4 * beat})`; g.lineWidth = u * 0.6; g.fillStyle = 'rgba(255,205,90,.16)'; g.beginPath(); g.roundRect(p.x + q, p.y + q, p.w - 2 * q, p.h - 2 * q, u * 1.6); g.fill(); g.stroke();
      if (drum) { this.shine(s, p.x, p.y, p.w, p.h, z * 1.05, 0.5 + 0.5 * beat); this.solid(s, c, p, 1.08 + 0.05 * beat, t < 0.25 ? 0 : (t - 0.25) * 2.7); return; } this.shine(s, p.x, p.y, p.w, p.h, z, 0.4 + 0.6 * beat); this.symbol(s, p.x, p.y, p.w, p.h, z); this.coinLabel(k, p.x, p.y, p.w, p.h, z); });
    this.drawTop(any);
  }
  private card(name: string, k: string, p: { x: number; y: number; w: number; h: number }, turn: number) {
    const w = Math.max(0.04, Math.abs(turn)); if (turn < 0) { this.cardBack(p, w); return; } const { g } = this; g.save(); g.translate(p.x + p.w / 2, 0); g.scale(w, 1); g.translate(-p.x - p.w / 2, 0); this.symbol(name, p.x, p.y, p.w, p.h); this.coinLabel(k, p.x, p.y, p.w, p.h, 1); g.restore();
  }
  private cardBack(p: { x: number; y: number; w: number; h: number }, w: number) {
    const { g } = this; const z = Math.min(p.w, p.h) * 0.84; const [a, b] = this.o.color; const cx = p.x + p.w / 2; const cy = p.y + p.h / 2; g.save(); g.translate(cx, cy); g.scale(w, 1); g.fillStyle = mix(a, b, 0.25); g.strokeStyle = '#ffe9a8'; g.lineWidth = z * 0.05; g.beginPath(); g.roundRect(-z / 2, -z / 2, z, z, z * 0.16); g.fill(); g.stroke();
    g.fillStyle = mix(a, '#ffffff', 0.35); g.beginPath(); for (let i = 0; i < 8; i += 1) { const t = (i * Math.PI) / 4; const d = z * (i % 2 ? 0.11 : 0.28); g.lineTo(Math.cos(t) * d, Math.sin(t) * d); } g.closePath(); g.fill(); g.restore();
  }
  private underGiant(c: number, r: number) { const b = this.giant; return !!b && c >= b.c && c < b.c + b.size && r >= b.r && r < b.r + b.size; }
  /** What lies over the symbols: the giant wild and the multipliers. */
  private drawTop(lit = false) {
    const { g } = this; const u = this.H / 100; const G = this.giant;
    if (G) {
      const a = this.cell(G.c, G.r); const z = this.cell(G.c + G.size - 1, G.r + G.size - 1); const w = z.x + z.w - a.x; const h = z.y + z.h - a.y; const y = a.y - this.giantY * (a.y + h); const [c0, c1] = this.o.color;
      const f = g.createLinearGradient(0, y, 0, y + h); f.addColorStop(0, mix(c0, '#fff3b0', 0.35)); f.addColorStop(1, mix(c1, c0, 0.4)); g.fillStyle = f; g.strokeStyle = lit ? '#fff' : '#ffe08a'; g.lineWidth = u * 0.9; g.beginPath(); g.roundRect(a.x + u * 0.4, y + u * 0.4, w - u * 0.8, h - u * 0.8, u * 2); g.fill(); g.stroke(); this.symbol(G.name ?? 'WILD', a.x, y, w, h);
    }
    if (this.links.length) { const l = this.links; const p = this.cell(l[0], 0); const ends = l.map((c) => { const q = this.cell(c, 0); const e = this.cell(c, this.grid[c].length - 1); return [q.y, e.y + e.h]; }); const z = this.cell(l[l.length - 1], 0); const y = Math.min(...ends.map((e) => e[0])); const h = Math.max(...ends.map((e) => e[1])) - y; g.strokeStyle = 'rgba(255,236,150,.35)'; g.lineWidth = u * 2.2; g.beginPath(); g.roundRect(p.x, y, z.x + z.w - p.x, h, u * 2); g.stroke(); g.strokeStyle = '#fff3b0'; g.lineWidth = u * 0.8; g.stroke(); }
    this.stuck.forEach(([c, r]) => { if (!this.reel[c] && !this.away && !this.offs.size) return; const p = this.cell(c, r); const q = u * 0.5; g.fillStyle = mix(this.o.color[1], this.o.color[0], 0.5); g.strokeStyle = '#ffe08a'; g.lineWidth = u * 0.7; g.beginPath(); g.roundRect(p.x + q, p.y + q, p.w - 2 * q, p.h - 2 * q, u * 1.6); g.fill(); g.stroke(); this.symbol('WILD', p.x, p.y, p.w, p.h); });
    this.bubbles.forEach((b, i) => { const p = this.cell(b.c, b.r); const R = Math.min(p.w, p.h) * 0.36; const x = p.x + p.w * 0.72 + Math.sin(this.rise * 9 + i) * (1 - this.rise) * p.w * 0.2; const y0 = p.y + p.h * 0.32; const y = y0 + (this.H + R - y0) * (1 - this.rise);
      const f = g.createRadialGradient(x - R * 0.35, y - R * 0.4, R * 0.1, x, y, R); f.addColorStop(0, 'rgba(255,255,255,.95)'); f.addColorStop(0.3, 'rgba(120,225,255,.8)'); f.addColorStop(1, 'rgba(10,90,150,.95)'); g.fillStyle = f; g.strokeStyle = '#d8faff'; g.lineWidth = u * 0.5; g.beginPath(); g.arc(x, y, R, 0, 7); g.fill(); g.stroke();
      const t = `×${b.x}`; g.font = `900 ${R * (t.length > 3 ? 0.68 : t.length > 2 ? 0.82 : 0.98)}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.strokeStyle = '#04243a'; g.lineWidth = R * 0.24; g.strokeText(t, x, y + R * 0.06); g.fillStyle = '#fff'; g.fillText(t, x, y + R * 0.06); });
  }
}
