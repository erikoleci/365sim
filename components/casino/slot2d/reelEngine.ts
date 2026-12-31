import { canvas as makeCanvas, fit, glowOf, GLOW, Pace, density } from './pace';
import { mix } from './boardEngine';
// The reel window of the slots: a plain 2D canvas (no libraries), 3 to 7 reels of 3 to 5 rows, plus an optional boost reel. It only animates: the symbols a spin stops on are always given
// to it (stop(grid)), they come from the server. Symbols that fly by while a reel turns are decoration.
const CELL_H = 240; const GAP = 8; const X0 = 50; const Y0 = 44; const SYM = 232;
const LINE_COLORS = ['#ffd34d', '#4dd8ff', '#7dff6b', '#d59bff', '#ff9a4d', '#ff6b8f', '#5fffd0', '#fff', '#8fa6ff', '#e0b080'];
const BOOST_W = 176; const BOOST_GAP = 22;
/** Reels are as wide as the screen allows, between these limits (tiles may be stretched less than free standing symbols). */
const MIN_CELL = 236; const MAX_TILE = 372; const MAX_FREE = 500;
const cy = (row: number) => Y0 + row * CELL_H + CELL_H / 2;

type Phase = 'idle' | 'spin' | 'bounce';
interface Reel { pos: number; v: number; phase: Phase; t: number; target: number | null; brake: number; seq: Map<number, string>; tease: boolean }
interface Win { line: number; count: number }
export interface Look { body: [string, string]; button: string; /** colours of the reels behind free standing symbols: edge, middle */ reel?: [string, string]; /** share of the picture (centred) that is used; 1 = all of it */ zoom?: number; captions: Record<string, string>; /** symbols without a tile: they stand free on dark reels */ free?: boolean; /** multipliers of the boost reel */ boost?: number[] }
interface Callbacks { onReelStop?: (reel: number, symbols: string[]) => void; onTease?: () => void }

export class SlotReels {
  private g: CanvasRenderingContext2D;
  private reels: Reel[];
  private sprites = new Map<string, HTMLCanvasElement>();
  private blurred = new Map<string, HTMLCanvasElement>();
  private glows = new Map<string, HTMLCanvasElement>();
  private under: HTMLCanvasElement | null = null; private over: HTMLCanvasElement | null = null; // the cabinet behind and the shading in front of the symbols: drawn once
  private big = new Map<string, HTMLCanvasElement>(); private refit: string[] = []; // full-size symbols, and the ones that still wait for their copy in the new size
  private trying: (() => void) | null = null;
  private pace = new Pace(); private bakedAt = 0; private active: boolean[] = []; private half = false;
  private raf = 0; private last = 0; private clock = 0; private dpr = 1; private dirty = true; private dead = false;
  private wins: Win[] = []; private scatterCells: string[] = []; private winAt = 0;
  private waiters: (() => void)[] = [];
  private fast = false;
  private boostLit = false;
  private night = false;
  private names: string[] = [];
  private boostNames: string[] = [];
  private W = 0; private H: number;
  private scale = 1; private ox = 0; private oy = 0; // where the cabinet stands on the canvas
  private n: number; // reels of the game (the boost reel comes after them)
  private rows: number;
  private ws: number[] = []; private xs: number[] = []; // width and left edge of every reel, the boost reel included
  private cx(r: number) { return this.xs[r] + this.ws[r] / 2; }

  constructor(private canvas: HTMLCanvasElement, private images: Record<string, HTMLImageElement>, grid: string[][], private lines: number[][], private lite: boolean, private look: Look, private cb: Callbacks = {}) {
    this.n = grid.length; this.rows = grid[0].length;
    this.H = 2 * Y0 + this.rows * CELL_H;
    if (look.boost) this.boostNames = look.boost.map((b) => `x${b}`);
    this.g = canvas.getContext('2d')!;
    this.names = Object.keys(images);
    this.reels = this.full(grid).map((col) => ({ pos: 0, v: 0, phase: 'idle' as Phase, t: 0, target: null, brake: 0, seq: new Map(col.map((s, i) => [i, s])), tease: false }));
    this.resize();
    this.raf = requestAnimationFrame(this.frame);
  }

  /** Tile -> bitmap once: its black corners are cut off, the star and the clover get their caption; plus a smeared copy for fast reels. */
  private bake(name: string, img: HTMLImageElement) {
    const sw = this.ws[0] - 8; const px = 464; const pw = Math.round((px * sw) / SYM);
    const c = document.createElement('canvas'); c.width = pw; c.height = px; const k = c.getContext('2d')!;
    const cut = img.naturalWidth * Math.max(0.028, (1 - (this.look.zoom ?? 1)) / 2); const src = img.naturalWidth - 2 * cut;
    k.imageSmoothingQuality = 'high';
    if (!this.look.free) { k.beginPath(); k.roundRect(2, 2, pw - 4, px - 4, pw > px ? 60 : 84); k.clip(); }
    if (this.look.free) { const f = Math.min((pw - 16) / img.naturalWidth, (px - 16) / img.naturalHeight); k.drawImage(img, (pw - img.naturalWidth * f) / 2, (px - img.naturalHeight * f) / 2, img.naturalWidth * f, img.naturalHeight * f); }
    else if (pw > px) {
      // wide tile: the picture's own edge colour runs on to both sides, the picture stands in the middle and melts into it
      const e = img.naturalWidth * 0.12; const h = img.naturalHeight;
const side = document.createElement('canvas'); side.width = 2; side.height = 3; const d = side.getContext('2d')!; d.imageSmoothingQuality = 'high'; // three averaged colours per side: soft, without streaks of leaves
      const col = document.createElement('canvas'); col.width = 2; col.height = 24; const cg = col.getContext('2d')!; cg.imageSmoothingQuality = 'high';
      cg.drawImage(img, e, h * 0.12, 6, h * 0.76, 0, 0, 1, 24); cg.drawImage(img, e, h * 0.12, 6, h * 0.76, 1, 0, 1, 24); // the left edge serves both sides: leaves and rinds lean to the right
      const px4 = cg.getImageData(0, 0, 2, 24).data;
      for (let x = 0; x < 2; x += 1) for (let y = 0; y < 3; y += 1) {
        // the median of 8 samples, so that a leaf or a drop near the edge does not colour it
        const pick = [0, 1, 2].map((ch) => Array.from({ length: 8 }, (_, n) => px4[((y * 8 + n) * 2 + x) * 4 + ch]).sort((a, b) => a - b)[4]);
        d.fillStyle = `rgb(${pick.join(',')})`; d.fillRect(x, y, 1, 1);
      }
      k.drawImage(side, 0, 0.5, 1, 2, 0, 0, pw / 2 + 1, px); k.drawImage(side, 1, 0.5, 1, 2, pw / 2, 0, pw / 2, px);
      const m = document.createElement('canvas'); m.width = px; m.height = px; const q = m.getContext('2d')!; q.imageSmoothingQuality = 'high';
      const inner = img.naturalWidth * 0.075; q.drawImage(img, inner, inner, img.naturalWidth - 2 * inner, h - 2 * inner, 0, 0, px, px);
      // The background of the picture melts away over a wide edge, the fruit itself stays whole: a pixel counts as fruit when its
      // colour is far from the colour of the background beside it. Without this the picture looked like a square glued on the tile.
      const ink = q.getImageData(0, 0, px, px); const D = ink.data; const E = Math.round(px * 0.24);
      const N = 58; const near = new Float32Array(N * N); const tint: [number, number, number][] = []; const cell = px / N; // a coarse map, so that single pixels do not flicker
      for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) {
        const i = (Math.floor((y + 0.5) * cell) * px + Math.floor((x + 0.5) * cell)) * 4; const t = D[i]; const u = D[i + 1]; const v = D[i + 2];
        const sum = t + u + v + 1; tint[y * N + x] = [t / sum, u / sum, Math.max(t, u, v)];
      }
      const rim = tint.filter((_, i) => { const x = i % N; return x > 1 && x < N - 2 && (x < 5 || x > N - 6); }); const mid = (k: 0 | 1) => rim.map((c) => c[k]).sort((a, b) => a - b)[rim.length >> 1]; const br = mid(0); const bg = mid(1);
      let full = 0; tint.forEach(([r, gr, top], i) => { near[i] = top > 70 && Math.hypot(r - br, gr - bg) > 0.15 ? 1 : 0; const x = i % N; if (near[i] && (x < 5 || x > N - 6)) full += 1; });
      if (full > N * 10 * 0.35) near.fill(0); // a scene without one background: only the soft edge
      const soft = new Float32Array(N * N);
      for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) { let sum = 0; let n = 0; for (let j = -1; j < 2; j += 1) for (let i = -1; i < 2; i += 1) { const X = x + i; const Y = y + j; if (X >= 0 && Y >= 0 && X < N && Y < N) { sum += near[Y * N + X]; n += 1; } } soft[y * N + x] = sum / n; }
      const at = (fx: number, fy: number) => { const x = Math.min(N - 1.001, Math.max(0, fx)); const y = Math.min(N - 1.001, Math.max(0, fy)); const X = Math.floor(x); const Y = Math.floor(y); const p = x - X; const r = y - Y; return (soft[Y * N + X] * (1 - p) + soft[Y * N + X + 1] * p) * (1 - r) + (soft[(Y + 1) * N + X] * (1 - p) + soft[(Y + 1) * N + X + 1] * p) * r; };
      for (let y = 0; y < px; y += 1) for (let x = 0; x < px; x += 1) {
        const d = Math.min(x, px - 1 - x); if (d >= E) continue; const l = d / E; const ease = l * l * (3 - 2 * l); const keep = Math.min(1, at(x / cell - 0.5, y / cell - 0.5) * 1.4) * Math.min(1, d / (px * 0.03));
        D[(y * px + x) * 4 + 3] *= Math.max(ease, keep);
      }
      q.putImageData(ink, 0, 0);
      k.drawImage(m, (pw - px) / 2, 0);
    } else k.drawImage(img, cut, cut, src, src, 0, 0, pw, px);
    if (!this.look.free && (this.look.zoom || pw > px)) { k.strokeStyle = '#e2a83a'; k.lineWidth = pw > px ? 8 : 14; k.beginPath(); k.roundRect(7, 7, pw - 14, px - 14, pw > px ? 56 : 78); k.stroke(); }
    const label = this.look.captions[name] || '';
    if (label) {
      if (!this.look.free) {
      const shade = k.createLinearGradient(0, px - 130, 0, px); shade.addColorStop(0, 'rgba(20,0,0,0)'); shade.addColorStop(0.55, 'rgba(20,0,0,.85)'); shade.addColorStop(1, 'rgba(20,0,0,.95)');
      k.fillStyle = shade; k.fillRect(0, px - 130, pw, 130); }
      const gold = k.createLinearGradient(0, px - 74, 0, px - 22); gold.addColorStop(0, '#fff6c8'); gold.addColorStop(0.5, '#ffcf4a'); gold.addColorStop(1, '#c77d10');
      k.fillStyle = gold; k.font = `900 ${label.length > 5 ? 50 : 64}px Georgia, 'Times New Roman', serif`; k.textAlign = 'center'; k.textBaseline = 'middle'; if (this.look.free) { k.lineJoin = 'round'; k.strokeStyle = '#1a0408'; k.lineWidth = 20; k.strokeText(label, pw / 2, px - 46); } k.fillText(label, pw / 2, px - 46);
    }
    this.smear(name, c);
  }

  /** The medal of a multiplier on the boost reel. */
  private bakeBoost(value: number, i: number) {
    const c = document.createElement('canvas'); c.width = 336; c.height = 464; const k = c.getContext('2d')!;
    const tone = value === 1 ? ['#8d97a8', '#2a303b'] : [['#4fc3ff', '#0b3f8a'], ['#6fe36a', '#0c5a24'], ['#c98bff', '#4a1396'], ['#ff7a5c', '#8f0d1c']][Math.min(3, i - 1)];
    const x = 168; const y = 232; const r = value === 1 ? 104 : 138;
    const disc = (rad: number, a: string, b: string) => { const g = k.createLinearGradient(0, y - rad, 0, y + rad); g.addColorStop(0, a); g.addColorStop(1, b); k.fillStyle = g; k.beginPath(); k.arc(x, y, rad, 0, 7); k.fill(); };
    if (value > 1) { k.shadowColor = tone[0]; k.shadowBlur = 26; }
    disc(r, '#fff1bd', '#9a5f12'); k.shadowBlur = 0; disc(r - 9, '#7a4a10', '#ffe39a'); disc(r - 17, tone[0], tone[1]);
    k.fillStyle = 'rgba(255,255,255,.22)'; k.beginPath(); k.ellipse(x, y - r * 0.42, r * 0.66, r * 0.34, 0, 0, 7); k.fill();
    k.font = `900 ${value === 1 ? 92 : value > 9 ? 112 : 136}px Georgia, 'Times New Roman', serif`; k.textAlign = 'center'; k.textBaseline = 'middle'; k.lineJoin = 'round';
    k.strokeStyle = 'rgba(20,4,8,.85)'; k.lineWidth = 16; k.strokeText(`×${value}`, x, y + 6);
    const g = k.createLinearGradient(0, y - 60, 0, y + 60); g.addColorStop(0, '#fffbe0'); g.addColorStop(0.5, '#ffd257'); g.addColorStop(0.58, '#d08a18'); g.addColorStop(1, '#ffe8a0'); k.fillStyle = g; k.fillText(`×${value}`, x, y + 6);
    this.smear(`x${value}`, c);
  }
  private smear(name: string, c: HTMLCanvasElement) { this.big.set(name, c); this.copy(name); }
  /** The copies of a symbol in the size of the screen: plain, turning, shining. */
  private copy(name: string) {
    const c = this.big.get(name)!; const w = (name.startsWith('x') && this.boostNames.includes(name) ? BOOST_W : this.ws[0]) - 8;
    const k = this.scale; const pic = fit(c, c.width, c.height, w * k, SYM * k); this.sprites.set(name, pic);
    const b = makeCanvas(w * k, 330 * k); const g = b.getContext('2d')!; const n = 16; g.globalAlpha = 0.14;
    for (let i = 0; i < n; i += 1) g.drawImage(pic, 0, (i / (n - 1)) * 98 * k, b.width, SYM * k);
    this.blurred.set(name, b); this.glows.set(name, glowOf(pic, '#ffb52e'));
  }
  /** The game's grid + the boost column (its value stands in the middle row). */
  private full(grid: string[][], boost?: number) {
    if (!this.boostNames.length) return grid;
    const mid = Math.floor(this.rows / 2); const other = (i: number) => this.boostNames[(i * 2 + 1) % this.boostNames.length];
    return [...grid, Array.from({ length: this.rows }, (_, i) => (i === mid ? `x${boost ?? this.look.boost![this.look.boost!.length - 1]}` : other(i)))];
  }

  /** Fits the cabinet to the canvas: the reels get wider until they fill the page. */
  resize() {
    const w = this.canvas.clientWidth || 800; const h = this.canvas.clientHeight || 450;
    this.dpr = density(this.lite, this.pace.quality, w); const pw = Math.round(w * this.dpr); const ph = Math.round(h * this.dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) { this.canvas.width = pw; this.canvas.height = ph; }
    const rest = 2 * X0 + (this.n - 1) * GAP + (this.boostNames.length ? BOOST_GAP + BOOST_W : 0);
    const cw = Math.round(Math.max(MIN_CELL, Math.min(this.look.free ? MAX_FREE : MAX_TILE, (this.H * (w / h) - rest) / this.n)));
    const wider = cw !== this.ws[0];
    if (wider) {
      this.ws = Array.from({ length: this.n }, () => cw); this.xs = this.ws.map((_, i) => X0 + i * (cw + GAP)); this.W = rest + this.n * cw;
      if (this.boostNames.length) { this.xs.push(this.xs[this.n - 1] + cw + BOOST_GAP); this.ws.push(BOOST_W); }
    }
    this.scale = Math.min(pw / this.W, ph / this.H); this.ox = (pw - this.W * this.scale) / 2; this.oy = (ph - this.H * this.scale) / 2;
    if (!wider && Math.abs(this.scale / this.bakedAt - 1) > 0.01) { this.bakedAt = this.scale; this.refit = [...this.big.keys()]; } // one per frame, see frame()
    if (wider) {
      this.bakedAt = this.scale; this.refit = [];
      for (const [k, img] of Object.entries(this.images)) this.bake(k, img);
      this.look.boost?.forEach((b, i) => this.bakeBoost(b, i));
    }
    this.layers();
    this.dirty = true;
  }

  get turning() { return this.reels.some((r) => r.phase !== 'idle'); }
  setNight(on: boolean) { this.night = on; this.layers(); this.dirty = true; }
  /** Turns the reels behind the loading screen to see how fast this phone is (Pace.trial). */
  warm(): Promise<void> { return new Promise((ok) => { const seq = this.reels.map((r) => new Map(r.seq)); this.waiters.push(ok); this.trying = () => { this.trying = null; this.reels.forEach((r, i) => { r.pos = 0; r.v = 0; r.phase = 'idle'; r.seq = seq[i]; }); while (this.refit.length) this.copy(this.refit.pop()!); this.dirty = true; this.flush(); }; }); }
  private tryOut(ms: number) {
    this.reels.forEach((r, i) => { r.phase = 'spin'; r.v = 24; r.pos -= 0.4; for (const k of r.seq.keys()) if (k > r.pos + this.rows + 2) r.seq.delete(k); this.drawReel(r, i, null, false); });
    const what = this.pace.trial(ms); if (what === 'size') this.resize(); else if (what === 'done') this.trying?.();
  }
  setFast(on: boolean) { this.fast = on; }

  start() {
    this.clearWins();
    this.reels.forEach((r) => { r.phase = 'spin'; r.t = 0; r.v = 0; r.target = null; r.tease = false; });
  }

  /** Lands the reels on `grid`, left to right. Resolves when the last one has settled (or the game was closed). */
  stop(result: string[][], boost?: number): Promise<void> {
    if (this.dead) return Promise.resolve();
    const grid = this.full(result, boost);
    const gap = this.fast ? 2 : 7; // rows between one reel's stop and the next
    let scatters = 0; let extra = 0;
    this.reels.forEach((r, i) => {
      const lead = this.fast ? 4 : 9;
      r.tease = !this.fast && scatters >= 2 && i < this.n; // two scatters are down: every reel after them takes its time
      if (r.tease) extra += 16;
      const target = Math.floor(r.pos) - lead - i * gap - extra;
      grid[i].forEach((s, row) => r.seq.set(target + row, s));
      r.target = target;
      if (grid[i].includes('SCATTER')) scatters += 1;
    });
    return new Promise((done) => { this.waiters.push(done); });
  }

  /** Puts symbols on still reels at once (a failed spin goes back to what was there). */
  reset(still: string[][]) {
    const grid = this.full(still);
    this.reels.forEach((r, i) => { r.phase = 'idle'; r.pos = 0; r.v = 0; r.target = null; r.seq = new Map(grid[i].map((s, k) => [k, s])); });
    this.dirty = true; this.flush();
  }

  /** Quick stop: a tap while the reels turn. */
  hurry() { this.fast = true; this.reels.forEach((r) => { if (r.target === null || r.phase !== 'spin') return; const left = r.pos - r.target; if (left > 4) { const jump = Math.floor(left - 3); r.pos -= jump; } r.tease = false; }); }

  showWins(wins: Win[], grid: string[][], scatters: boolean, boost = 1) {
    this.boostLit = boost > 1 && wins.length > 0;
    this.wins = wins; this.winAt = this.clock;
    this.scatterCells = scatters ? grid.flatMap((col, r) => col.map((s, row) => (s === 'SCATTER' ? `${r}-${row}` : '')).filter(Boolean)) : [];
  }
  clearWins() { this.boostLit = false; this.wins = []; this.scatterCells = []; this.dirty = true; }
  destroy() { this.dead = true; cancelAnimationFrame(this.raf); this.flush(); }
  private flush() { const w = this.waiters; this.waiters = []; w.forEach((f) => f()); }

  private symbolAt(r: Reel, i: number) {
    let s = r.seq.get(i);
    if (!s) { if (this.boostNames.length && r === this.reels[this.n]) { s = this.boostNames[Math.floor(Math.random() * this.boostNames.length)]; r.seq.set(i, s); return s; }
      const outer = r === this.reels[0] || r === this.reels[this.n - 1]; // the wild is not on the first and last reel, so it never flies by there
      do { s = this.names[Math.floor(Math.random() * this.names.length)]; } while (s === r.seq.get(i + 1) || (outer && s === 'WILD')); r.seq.set(i, s); }
    return s;
  }

  private step(r: Reel, i: number, dt: number) {
    if (r.phase === 'idle') return;
    r.t += dt;
    if (r.phase === 'spin') {
      const max = this.fast ? 34 : r.tease && this.reels[i - 1].phase === 'idle' ? 13 : 24;
      if (r.t < 0.09 + i * 0.03) r.v = -1.6; // small pull-back before the reel shoots off
      else r.v = r.v < 0 ? 4 : r.v + (max - r.v) * Math.min(1, dt * 11);
      r.pos -= r.v * dt;
      if (r.target !== null && r.pos <= r.target) {
        r.pos = r.target; r.phase = 'bounce'; r.t = 0;
        this.cb.onReelStop?.(i, Array.from({ length: this.rows }, (_, row) => r.seq.get(r.target! + row) || ''));
        if (this.reels[i + 1]?.tease) this.cb.onTease?.();
      }
    } else {
      const D = this.fast ? 0.16 : 0.3; const u = Math.min(1, r.t / D);
      r.pos = r.target! - 0.13 * Math.sin(Math.PI * u) * (1 - u);
      if (u >= 1) {
        // back to the first rows, so the numbers never grow and old rows are forgotten
        r.seq = new Map(Array.from({ length: this.rows }, (_, k) => [k, r.seq.get(r.target! + k)!]));
        r.pos = 0; r.target = null; r.phase = 'idle'; r.v = 0;
        if (!this.turning) this.flush();
      }
    }
    for (const k of r.seq.keys()) if (k > r.pos + this.rows + 2) r.seq.delete(k);
  }

  private frame = (now: number) => {
    if (this.dead) return; this.raf = requestAnimationFrame(this.frame); // asked for first: a frame that fails never stops the reels
    const ms = this.last ? now - this.last : 0; const dt = Math.min(0.05, ms / 1000); this.last = now; this.clock += dt;
    if (this.trying) { this.tryOut(ms); return; }
    const moving = this.turning;
    if (!moving && this.refit.length) { this.copy(this.refit.pop()!); this.dirty = true; }
    if (moving) this.pace.frame(ms); else if (this.pace.settle()) this.resize();
    this.reels.forEach((r, i) => this.step(r, i, dt));
    const shining = this.wins.length > 0 || this.scatterCells.length > 0; this.half = !this.half;
    if (this.dirty || moving && this.reels.some((r) => r.tease) || shining && (moving || this.half)) { this.dirty = false; this.active = this.reels.map(() => true); this.draw(); }
    else if (moving) { // only the reels that turn, or stood still just now
      const now2 = this.reels.map((r) => r.phase !== 'idle'); const g = this.g;
      this.reels.forEach((r, i) => { if (now2[i] || this.active[i]) this.drawReel(r, i, null, false); }); this.active = now2; g.setTransform(1, 0, 0, 1, 0, 0);
    } else if (this.active.some(Boolean)) { this.active = []; this.draw(); }
  };

  /** One reel: what stands behind it, its symbols, the shading of the drum. */
  private drawReel(r: Reel, i: number, litCells: Set<string> | null, any: boolean) {
    const { g } = this; const k = this.scale; const sw = this.ws[i] - 8; const H = CELL_H * this.rows;
    // the piece of the canvas this reel owns, in whole pixels
    const px = Math.floor(this.ox + (this.xs[i] - 2) * k); const py = Math.max(0, Math.floor(this.oy + (Y0 - 2) * k)); const pw = Math.min(this.canvas.width - px, Math.ceil((this.ws[i] + 4) * k) + 1); const ph = Math.min(this.canvas.height - py, Math.ceil((H + 4) * k) + 1);
    if (!this.under || !this.over || pw <= 0 || ph <= 0) return;
    g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(this.under, px, py, pw, ph, px, py, pw, ph);
      g.save(); g.setTransform(k, 0, 0, k, this.ox, this.oy); g.beginPath(); g.rect(this.xs[i], Y0, this.ws[i], H); g.clip();
      const base = Math.floor(r.pos); const fast = r.phase === 'spin' && r.v > 11;
      for (let n = -1; n <= this.rows; n += 1) {
        const idx = base + n; const y = Y0 + (idx - r.pos) * CELL_H + CELL_H / 2;
        const name = this.symbolAt(r, idx);
        if (fast) { g.drawImage(this.blurred.get(name)!, this.cx(i) - sw / 2, y - 165, sw, 330); continue; }
        const lit = r.phase === 'idle' && !!litCells?.has(`${i}-${n}`);
        if (lit) continue; // winners are drawn last, above the lines
        g.globalAlpha = any && r.phase === 'idle' ? (this.look.free ? 0.45 : 0.34) : 1;
        g.drawImage(this.sprites.get(name)!, this.cx(i) - sw / 2, y - SYM / 2, sw, SYM);
        g.globalAlpha = 1;
      }
      g.restore();
    // the middle of the drum has no shade: only its ends and its rim are laid over
    g.setTransform(1, 0, 0, 1, 0, 0); const end = Math.ceil(ph * 0.21);
    if (this.look.free || i === this.n) g.drawImage(this.over, px, py, pw, ph, px, py, pw, ph);
    else { g.drawImage(this.over, px, py, pw, end, px, py, pw, end); g.drawImage(this.over, px, py + ph - end, pw, end, px, py + ph - end, pw, end); }
    g.setTransform(k, 0, 0, k, this.ox, this.oy);
  }

  private draw() {
    const { g } = this; const k = this.scale;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.canvas.width, this.canvas.height); if (this.under) g.drawImage(this.under, 0, 0); g.setTransform(k, 0, 0, k, this.ox, this.oy);
    const litCells = new Set(this.scatterCells);
    const t = this.clock - this.winAt;
    // first every winning line together, then one after the other
    const single = this.wins.length > 1 && t > 1.4 ? this.wins[Math.floor((t - 1.4) / 1.1) % this.wins.length] : null;
    const shown = single ? [single] : this.wins;
    shown.forEach((w) => { for (let r = 0; r < w.count; r += 1) litCells.add(`${r}-${this.lines[w.line][r]}`); });
    const any = this.wins.length > 0 || this.scatterCells.length > 0;
    if (this.boostLit) litCells.add(`${this.n}-${Math.floor(this.rows / 2)}`);

    this.reels.forEach((r, i) => this.drawReel(r, i, litCells, any));
    this.reels.forEach((r, i) => {
      const x = this.xs[i]; const cw = this.ws[i];
      if (r.tease && r.phase === 'spin' && this.reels[i - 1].phase === 'idle') {
        const lw = 9 + 4 * Math.sin(this.clock * 14); g.beginPath(); g.roundRect(x + 5, Y0 + 5, cw - 10, CELL_H * this.rows - 10, 14);
        for (const [w, c] of [[lw + 26, 'rgba(255,154,43,.16)'], [lw + 12, 'rgba(255,154,43,.28)'], [lw, '#ffd34d']] as [number, string][]) { g.lineWidth = w; g.strokeStyle = c; g.stroke(); }
      }
    });

    if (any && !this.turning) {
      shown.forEach((w) => this.drawLine(w, Math.min(1, t / 0.35)));
      litCells.forEach((cell) => {
        const [r, row] = cell.split('-').map(Number); const name = this.symbolAt(this.reels[r], row); const s = this.sprites.get(name)!; const glow = this.glows.get(name)!;
        const beat = 0.5 + 0.5 * Math.sin(t * 6); const p = 1 + (this.look.free ? 0.07 : 0.035) * beat; const sw = this.ws[r] - 8;
        g.save(); g.translate(this.cx(r), cy(row)); g.scale(p, p);
        const gp = SYM * GLOW; g.globalAlpha = 0.45 + 0.55 * beat; g.drawImage(glow, -sw / 2 - gp, -SYM / 2 - gp, sw + 2 * gp, SYM + 2 * gp); g.globalAlpha = 1; g.drawImage(s, -sw / 2, -SYM / 2, sw, SYM);
        g.strokeStyle = `rgba(255,${200 + Math.round(40 * beat)},110,${0.65 + 0.35 * beat})`; g.lineWidth = 5; g.beginPath(); g.roundRect(-sw / 2 + 2, -SYM / 2 + 2, sw - 4, SYM - 4, 28); g.stroke();
        // a band of light runs over the tile
        if (!this.look.free && r !== this.n) { const u = (t * 0.7 + r * 0.12) % 1.6; if (u < 1) { g.beginPath(); g.roundRect(-sw / 2, -SYM / 2, sw, SYM, 28); g.clip(); g.rotate(0.45); const sx = -sw + u * sw * 2; const sh = g.createLinearGradient(sx - 40, 0, sx + 40, 0); sh.addColorStop(0, 'rgba(255,255,255,0)'); sh.addColorStop(0.5, 'rgba(255,255,255,.4)'); sh.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = sh; g.fillRect(sx - 40, -SYM * 1.5, 80, SYM * 3); } }
        g.restore();
      });
    }
    if (shown.length) this.lineTabs(new Set(shown.map((w) => w.line)));
  }

  private drawLine(w: Win, u: number) {
    const { g } = this; const rows = this.lines[w.line]; const o = (((w.line % 9) - 4) * 7);
    const end = this.xs[this.n - 1] + this.ws[this.n - 1] + (this.boostNames.length ? BOOST_GAP / 2 : 12);
    const pts: [number, number][] = [[X0 - 12, cy(rows[0]) + o], ...rows.map((row, r): [number, number] => [this.cx(r), cy(row) + o]), [end, cy(rows[rows.length - 1]) + o]];
    g.save(); g.beginPath(); g.rect(0, 0, X0 - 12 + (end - X0 + 12) * u, this.H); g.clip(); g.lineJoin = 'round'; g.lineCap = 'round';
    const go = (c: string, lw: number) => { g.strokeStyle = c; g.lineWidth = lw; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); };
    const c = LINE_COLORS[w.line % LINE_COLORS.length]; g.globalAlpha = 0.16; go(c, 26); g.globalAlpha = 0.3; go(c, 14); g.globalAlpha = 1; go(c, 6); go('rgba(255,255,255,.85)', 2);
    g.restore();
  }

  /** Everything that does not move, drawn once per size (and once more for the light of the free spins). */
  private layers() {
    const screen = this.g; const layer = (paint: () => void) => { const c = makeCanvas(this.canvas.width, this.canvas.height); this.g = c.getContext('2d')!; this.g.setTransform(this.scale, 0, 0, this.scale, this.ox, this.oy); paint(); return c; };
    this.under = layer(() => { this.frameBack(); this.lineTabs(new Set()); const { g } = this; this.reels.forEach((_, i) => { const x = this.xs[i]; const cw = this.ws[i];
      if (this.look.free || i === this.n) {
        // free standing symbols: a dark lacquered reel with light in the middle
        const l = g.createLinearGradient(x, 0, x + cw, 0); const [edge, mid] = i === this.n ? ['#2a1503', '#5a3308'] : this.night ? ['#3a1a8c', '#8a4cf0'] : this.look.reel ?? [mix(this.look.body[0], this.look.button, 0.35), mix(this.look.button, '#ffffff', 0.18)];
        l.addColorStop(0, edge); l.addColorStop(0.5, mid); l.addColorStop(1, edge); g.fillStyle = l;
      } else g.fillStyle = this.look.body[0];
      g.beginPath(); g.roundRect(x, Y0, cw, CELL_H * this.rows, 16); g.fill();
    }); });
    this.over = layer(() => { const { g } = this; this.reels.forEach((_, i) => { const x = this.xs[i]; const cw = this.ws[i];
      // the drum: darker towards the top and the bottom edge
      const drum = g.createLinearGradient(0, Y0, 0, Y0 + CELL_H * this.rows); const ink = '0,0,0';
      drum.addColorStop(0, `rgba(${ink},.4)`); drum.addColorStop(0.09, `rgba(${ink},.06)`); drum.addColorStop(0.2, `rgba(${ink},0)`); drum.addColorStop(0.8, `rgba(${ink},0)`); drum.addColorStop(0.91, `rgba(${ink},.06)`); drum.addColorStop(1, `rgba(${ink},.4)`);
      g.fillStyle = drum; g.beginPath(); g.roundRect(x, Y0, cw, CELL_H * this.rows, 16); g.fill();
      if (this.look.free || i === this.n) { g.strokeStyle = i === this.n ? '#ffd978' : 'rgba(226,168,58,.75)'; g.lineWidth = i === this.n ? 5 : 3; g.beginPath(); g.roundRect(x, Y0, cw, CELL_H * this.rows, 16); g.stroke(); }
      if (i === this.n) { const m = cy(Math.floor(this.rows / 2)); for (const [ax, d] of [[x - 3, 1], [x + cw + 3, -1]]) { g.fillStyle = '#ffd978'; g.beginPath(); g.moveTo(ax, m - 20); g.lineTo(ax + 22 * d, m); g.lineTo(ax, m + 20); g.fill(); } }
    }); });
    this.g = screen;
  }

  // The cabinet: polished black with a thin gold edge (violet light in the free spins).
  private frameBack() {
    const { g } = this;
    const box = (d: number, r: number, fill: string | CanvasGradient) => { g.fillStyle = fill; g.beginPath(); g.roundRect(d, d, this.W - 2 * d, this.H - 2 * d, r); g.fill(); };
    const gold = g.createLinearGradient(0, 0, this.W, this.H); [[0, '#fff1bd'], [0.18, '#c98a22'], [0.38, '#ffe39a'], [0.6, '#9a5f12'], [0.82, '#ffd978'], [1, '#a86a16']].forEach(([o, c]) => gold.addColorStop(o as number, c as string));
    const body = g.createLinearGradient(0, 0, 0, this.H); const hue = this.night ? '#7a3ce0' : this.look.button; body.addColorStop(0, hue); body.addColorStop(0.5, this.night ? '#3a1a6b' : this.look.body[0]); body.addColorStop(1, hue);
    box(0, 34, gold); box(5, 30, body); box(34, 22, gold); box(37, 20, this.night ? '#24104a' : this.look.body[1]);
  }

  // Numbered tabs on both sides of the frame, one per pay line, at the row where the line starts and ends.
  private lineTabs(on: Set<number>) {
    const { g } = this;
    if (this.lines.length > 15) return; // no room for more; the paytable shows them
    for (const side of [0, 1]) {
      const perRow: number[][] = Array.from({ length: this.rows }, () => []);
      this.lines.forEach((l, i) => perRow[l[side ? this.n - 1 : 0]].push(i));
      perRow.forEach((ids, row) => ids.forEach((id, j) => {
        const y = cy(row) + (j - (ids.length - 1) / 2) * 46; const x = side ? this.W - 20 : 20; const lit = on.has(id); if (on.size && !lit) return; // the others stand on the cabinet already
        g.font = '800 21px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillStyle = lit ? LINE_COLORS[id % LINE_COLORS.length] : 'rgba(255,226,160,.7)'; g.fillText(String(id + 1), x, y);
      }));
    }
  }
}
