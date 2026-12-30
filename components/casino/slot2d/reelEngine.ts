// The reel window of the slots: a plain 2D canvas (no libraries), 3 to 7 reels of 3 rows. It only animates: the symbols a spin stops on are always given
// to it (stop(grid)), they come from the server. Symbols that fly by while a reel turns are decoration.
export const VIEW_H = 808;
const ROWS = 3;
const CELL_H = 240; const GAP = 8; const X0 = 50; const Y0 = 44; const SYM = 232;
const LINE_COLORS = ['#ffd34d', '#4dd8ff', '#7dff6b', '#d59bff', '#ff9a4d', '#ff6b8f', '#5fffd0', '#fff', '#8fa6ff', '#e0b080'];
/** Games with few reels get wide tiles, so that every slot fills a landscape screen. */
const cellWidth = (reels: number) => (reels <= 3 ? 356 : reels === 4 ? 312 : 240);
/** Width of the drawing for a number of reels (its height is always VIEW_H). */
export const viewWidth = (reels: number) => 2 * X0 + reels * cellWidth(reels) + (reels - 1) * GAP;
const cy = (row: number) => Y0 + row * CELL_H + CELL_H / 2;

type Phase = 'idle' | 'spin' | 'bounce';
interface Reel { pos: number; v: number; phase: Phase; t: number; target: number | null; brake: number; seq: Map<number, string>; tease: boolean }
interface Win { line: number; count: number }
export interface Look { body: [string, string]; /** share of the picture (centred) that is used; 1 = all of it */ zoom?: number; captions: Record<string, string> }
interface Callbacks { onReelStop?: (reel: number, symbols: string[]) => void; onTease?: () => void }

export class SlotReels {
  private g: CanvasRenderingContext2D;
  private reels: Reel[];
  private sprites = new Map<string, HTMLCanvasElement>();
  private blurred = new Map<string, HTMLCanvasElement>();
  private raf = 0; private last = 0; private clock = 0; private dpr = 1; private dirty = true; private dead = false;
  private wins: Win[] = []; private scatterCells: string[] = []; private winAt = 0;
  private waiters: (() => void)[] = [];
  private fast = false;
  private night = false;
  private W: number;
  private cw: number; // width of a reel
  private sw: number; // width of a tile
  private cx(r: number) { return X0 + r * (this.cw + GAP) + this.cw / 2; }

  constructor(private canvas: HTMLCanvasElement, images: Record<string, HTMLImageElement>, grid: string[][], private lines: number[][], private lite: boolean, private look: Look, private cb: Callbacks = {}) {
    this.W = viewWidth(grid.length); this.cw = cellWidth(grid.length); this.sw = this.cw - 8;
    this.g = canvas.getContext('2d')!;
    this.names = Object.keys(images);
    for (const [k, img] of Object.entries(images)) this.bake(k, img);
    this.reels = grid.map((col) => ({ pos: 0, v: 0, phase: 'idle' as Phase, t: 0, target: null, brake: 0, seq: new Map(col.map((s, i) => [i, s])), tease: false }));
    this.resize();
    this.raf = requestAnimationFrame(this.frame);
  }
  private names: string[] = [];

  /** Tile -> bitmap once: its black corners are cut off, the star and the clover get their caption; plus a smeared copy for fast reels. */
  private bake(name: string, img: HTMLImageElement) {
    const px = 464; const pw = Math.round((px * this.sw) / SYM);
    const c = document.createElement('canvas'); c.width = pw; c.height = px; const k = c.getContext('2d')!;
    const cut = img.naturalWidth * Math.max(0.028, (1 - (this.look.zoom ?? 1)) / 2); const src = img.naturalWidth - 2 * cut;
    k.imageSmoothingQuality = 'high'; k.beginPath(); k.roundRect(2, 2, pw - 4, px - 4, pw > px ? 60 : 84); k.clip();
    if (pw > px) {
      // wide tile: the picture's own edge colour runs on to both sides, the picture stands in the middle and melts into it
      const e = img.naturalWidth * 0.12; const h = img.naturalHeight;
const side = document.createElement('canvas'); side.width = 2; side.height = 3; const d = side.getContext('2d')!; d.imageSmoothingQuality = 'high'; // three averaged colours per side: soft, without streaks of leaves
      const col = document.createElement('canvas'); col.width = 2; col.height = 24; const cg = col.getContext('2d')!; cg.imageSmoothingQuality = 'high';
      cg.drawImage(img, e, h * 0.12, 6, h * 0.76, 0, 0, 1, 24); cg.drawImage(img, img.naturalWidth - e - 6, h * 0.12, 6, h * 0.76, 1, 0, 1, 24);
      const px4 = cg.getImageData(0, 0, 2, 24).data;
      for (let x = 0; x < 2; x += 1) for (let y = 0; y < 3; y += 1) {
        // the median of 8 samples, so that a leaf or a drop near the edge does not colour it
        const pick = [0, 1, 2].map((ch) => Array.from({ length: 8 }, (_, n) => px4[((y * 8 + n) * 2 + x) * 4 + ch]).sort((a, b) => a - b)[4]);
        d.fillStyle = `rgb(${pick.join(',')})`; d.fillRect(x, y, 1, 1);
      }
      k.drawImage(side, 0, 0.5, 1, 2, 0, 0, pw / 2 + 1, px); k.drawImage(side, 1, 0.5, 1, 2, pw / 2, 0, pw / 2, px);
      const m = document.createElement('canvas'); m.width = px; m.height = px; const q = m.getContext('2d')!; q.imageSmoothingQuality = 'high';
      const inner = img.naturalWidth * 0.075; q.drawImage(img, inner, inner, img.naturalWidth - 2 * inner, h - 2 * inner, 0, 0, px, px);
      const fade = q.createLinearGradient(0, 0, px, 0); fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(0.07, '#000'); fade.addColorStop(0.93, '#000'); fade.addColorStop(1, 'rgba(0,0,0,0)');
      q.globalCompositeOperation = 'destination-in'; q.fillStyle = fade; q.fillRect(0, 0, px, px);
      k.drawImage(m, (pw - px) / 2, 0);
    } else k.drawImage(img, cut, cut, src, src, 0, 0, pw, px);
    if (this.look.zoom || pw > px) { k.strokeStyle = '#e2a83a'; k.lineWidth = pw > px ? 8 : 14; k.beginPath(); k.roundRect(7, 7, pw - 14, px - 14, pw > px ? 56 : 78); k.stroke(); }
    const label = this.look.captions[name] || '';
    if (label) {
      const shade = k.createLinearGradient(0, px - 130, 0, px); shade.addColorStop(0, 'rgba(20,0,0,0)'); shade.addColorStop(0.55, 'rgba(20,0,0,.85)'); shade.addColorStop(1, 'rgba(20,0,0,.95)');
      k.fillStyle = shade; k.fillRect(0, px - 130, pw, 130);
      const gold = k.createLinearGradient(0, px - 74, 0, px - 22); gold.addColorStop(0, '#fff6c8'); gold.addColorStop(0.5, '#ffcf4a'); gold.addColorStop(1, '#c77d10');
      k.fillStyle = gold; k.font = `900 ${label.length > 5 ? 50 : 64}px Georgia, 'Times New Roman', serif`; k.textAlign = 'center'; k.textBaseline = 'middle'; k.fillText(label, pw / 2, px - 46);
    }
    this.sprites.set(name, c);
    const b = document.createElement('canvas'); b.width = this.sw; b.height = 330; const bg = b.getContext('2d')!;
    const n = 16; bg.globalAlpha = 0.14;
    for (let i = 0; i < n; i += 1) bg.drawImage(c, 0, (i / (n - 1)) * 98, this.sw, SYM);
    this.blurred.set(name, b);
  }

  resize() {
    const w = this.canvas.clientWidth || 600;
    this.dpr = Math.min(this.lite ? 1.25 : 2, window.devicePixelRatio || 1);
    const pw = Math.min(2200, Math.round(w * this.dpr)); const ph = Math.round((pw * VIEW_H) / this.W);
    if (this.canvas.width !== pw || this.canvas.height !== ph) { this.canvas.width = pw; this.canvas.height = ph; }
    this.dirty = true;
  }

  get turning() { return this.reels.some((r) => r.phase !== 'idle'); }
  setNight(on: boolean) { this.night = on; this.dirty = true; }
  setFast(on: boolean) { this.fast = on; }

  start() {
    this.clearWins();
    this.reels.forEach((r) => { r.phase = 'spin'; r.t = 0; r.v = 0; r.target = null; r.tease = false; });
  }

  /** Lands the reels on `grid`, left to right. Resolves when the last one has settled (or the game was closed). */
  stop(grid: string[][]): Promise<void> {
    if (this.dead) return Promise.resolve();
    const gap = this.fast ? 2 : 7; // rows between one reel's stop and the next
    let scatters = 0; let extra = 0;
    this.reels.forEach((r, i) => {
      const lead = this.fast ? 4 : 9;
      r.tease = !this.fast && scatters >= 2; // two scatters are down: every reel after them takes its time
      if (r.tease) extra += 16;
      const target = Math.floor(r.pos) - lead - i * gap - extra;
      grid[i].forEach((s, row) => r.seq.set(target + row, s));
      r.target = target;
      if (grid[i].includes('SCATTER')) scatters += 1;
    });
    return new Promise((done) => { this.waiters.push(done); });
  }

  /** Puts symbols on still reels at once (a failed spin goes back to what was there). */
  reset(grid: string[][]) {
    this.reels.forEach((r, i) => { r.phase = 'idle'; r.pos = 0; r.v = 0; r.target = null; r.seq = new Map(grid[i].map((s, k) => [k, s])); });
    this.dirty = true; this.flush();
  }

  /** Quick stop: a tap while the reels turn. */
  hurry() { this.fast = true; this.reels.forEach((r) => { if (r.target === null || r.phase !== 'spin') return; const left = r.pos - r.target; if (left > 4) { const jump = Math.floor(left - 3); r.pos -= jump; } r.tease = false; }); }

  showWins(wins: Win[], grid: string[][], scatters: boolean) {
    this.wins = wins; this.winAt = this.clock;
    this.scatterCells = scatters ? grid.flatMap((col, r) => col.map((s, row) => (s === 'SCATTER' ? `${r}-${row}` : '')).filter(Boolean)) : [];
  }
  clearWins() { this.wins = []; this.scatterCells = []; this.dirty = true; }
  destroy() { this.dead = true; cancelAnimationFrame(this.raf); this.flush(); }
  private flush() { const w = this.waiters; this.waiters = []; w.forEach((f) => f()); }

  private symbolAt(r: Reel, i: number) {
    let s = r.seq.get(i);
    if (!s) { const outer = r === this.reels[0] || r === this.reels[this.reels.length - 1]; // the wild is not on the first and last reel, so it never flies by there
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
        this.cb.onReelStop?.(i, [0, 1, 2].map((row) => r.seq.get(r.target! + row) || ''));
        if (this.reels[i + 1]?.tease) this.cb.onTease?.();
      }
    } else {
      const D = this.fast ? 0.16 : 0.3; const u = Math.min(1, r.t / D);
      r.pos = r.target! - 0.13 * Math.sin(Math.PI * u) * (1 - u);
      if (u >= 1) {
        // back to rows 0..2, so the numbers never grow and old rows are forgotten
        r.seq = new Map([0, 1, 2].map((k) => [k, r.seq.get(r.target! + k)!]));
        r.pos = 0; r.target = null; r.phase = 'idle'; r.v = 0;
        if (!this.turning) this.flush();
      }
    }
    for (const k of r.seq.keys()) if (k > r.pos + 5) r.seq.delete(k);
  }

  private frame = (now: number) => {
    if (this.dead) return;
    const dt = Math.min(0.05, this.last ? (now - this.last) / 1000 : 0); this.last = now; this.clock += dt;
    const moving = this.turning;
    this.reels.forEach((r, i) => this.step(r, i, dt));
    if (moving || this.dirty || this.wins.length || this.scatterCells.length) { this.dirty = false; this.draw(); }
    this.raf = requestAnimationFrame(this.frame);
  };

  private draw() {
    const { g } = this; const k = this.canvas.width / this.W;
    g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, this.W, VIEW_H);
    this.frameBack();
    const litCells = new Set(this.scatterCells);
    const t = this.clock - this.winAt;
    // first every winning line together, then one after the other
    const single = this.wins.length > 1 && t > 1.4 ? this.wins[Math.floor((t - 1.4) / 1.1) % this.wins.length] : null;
    const shown = single ? [single] : this.wins;
    shown.forEach((w) => { for (let r = 0; r < w.count; r += 1) litCells.add(`${r}-${this.lines[w.line][r]}`); });
    const any = this.wins.length > 0 || this.scatterCells.length > 0;

    this.reels.forEach((r, i) => {
      const x = X0 + i * (this.cw + GAP);
      g.save(); g.beginPath(); g.roundRect(x, Y0, this.cw, CELL_H * ROWS, 16); g.clip();
      g.fillStyle = '#0a0203'; g.fillRect(x, Y0, this.cw, CELL_H * ROWS);
      const base = Math.floor(r.pos); const fast = r.phase === 'spin' && r.v > 11;
      for (let n = -1; n <= ROWS; n += 1) {
        const idx = base + n; const y = Y0 + (idx - r.pos) * CELL_H + CELL_H / 2;
        const name = this.symbolAt(r, idx);
        if (fast) { g.drawImage(this.blurred.get(name)!, this.cx(i) - this.sw / 2, y - 165, this.sw, 330); continue; }
        const lit = r.phase === 'idle' && litCells.has(`${i}-${n}`);
        if (lit) continue; // winners are drawn last, above the lines
        g.globalAlpha = any && r.phase === 'idle' ? 0.32 : 1;
        g.drawImage(this.sprites.get(name)!, this.cx(i) - this.sw / 2, y - SYM / 2, this.sw, SYM);
        g.globalAlpha = 1;
      }
      // the drum: darker towards the top and the bottom edge
      const drum = g.createLinearGradient(0, Y0, 0, Y0 + CELL_H * ROWS); const ink = '0,0,0';
      drum.addColorStop(0, `rgba(${ink},.72)`); drum.addColorStop(0.09, `rgba(${ink},.1)`); drum.addColorStop(0.2, `rgba(${ink},0)`); drum.addColorStop(0.8, `rgba(${ink},0)`); drum.addColorStop(0.91, `rgba(${ink},.1)`); drum.addColorStop(1, `rgba(${ink},.72)`);
      g.fillStyle = drum; g.fillRect(x, Y0, this.cw, CELL_H * ROWS);
      g.restore();
      if (r.tease && r.phase === 'spin' && this.reels[i - 1].phase === 'idle') {
        g.save(); g.strokeStyle = '#ffd34d'; g.shadowColor = '#ff9a2b'; g.shadowBlur = 26 * k; g.lineWidth = 9 + 4 * Math.sin(this.clock * 14);
        g.beginPath(); g.roundRect(x + 5, Y0 + 5, this.cw - 10, CELL_H * ROWS - 10, 14); g.stroke(); g.restore();
      }
    });

    if (any && !this.turning) {
      shown.forEach((w) => this.drawLine(w, Math.min(1, t / 0.35)));
      litCells.forEach((cell) => {
        const [r, row] = cell.split('-').map(Number); const s = this.sprites.get(this.symbolAt(this.reels[r], row))!;
        const beat = 0.5 + 0.5 * Math.sin(t * 6); const p = 1 + 0.035 * beat;
        g.save(); g.translate(this.cx(r), cy(row)); g.scale(p, p);
        g.shadowColor = '#ffb52e'; g.shadowBlur = (18 + 26 * beat) * k; g.drawImage(s, -this.sw / 2, -SYM / 2, this.sw, SYM); g.shadowBlur = 0;
        g.strokeStyle = `rgba(255,${200 + Math.round(40 * beat)},110,${0.65 + 0.35 * beat})`; g.lineWidth = 5; g.beginPath(); g.roundRect(-this.sw / 2 + 2, -SYM / 2 + 2, this.sw - 4, SYM - 4, 28); g.stroke();
        // a band of light runs over the tile
        const u = (t * 0.7 + r * 0.12) % 1.6; if (u < 1) { g.beginPath(); g.roundRect(-this.sw / 2, -SYM / 2, this.sw, SYM, 28); g.clip(); g.rotate(0.45); const sx = -this.sw + u * this.sw * 2; const sh = g.createLinearGradient(sx - 40, 0, sx + 40, 0); sh.addColorStop(0, 'rgba(255,255,255,0)'); sh.addColorStop(0.5, 'rgba(255,255,255,.4)'); sh.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = sh; g.fillRect(sx - 40, -SYM * 1.5, 80, SYM * 3); }
        g.restore();
      });
    }
    this.lineTabs(new Set(shown.map((w) => w.line)));
  }

  private drawLine(w: Win, u: number) {
    const { g } = this; const rows = this.lines[w.line]; const o = (((w.line % 9) - 4) * 7);
    const pts: [number, number][] = [[X0 - 12, cy(rows[0]) + o], ...rows.map((row, r): [number, number] => [this.cx(r), cy(row) + o]), [this.W - X0 + 12, cy(rows[rows.length - 1]) + o]];
    g.save(); g.beginPath(); g.rect(0, 0, X0 - 12 + (this.W - 2 * X0 + 24) * u, VIEW_H); g.clip(); g.lineJoin = 'round'; g.lineCap = 'round';
    const go = (c: string, lw: number) => { g.strokeStyle = c; g.lineWidth = lw; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); };
    const c = LINE_COLORS[w.line % LINE_COLORS.length]; g.shadowColor = c; g.shadowBlur = 22 * (this.canvas.width / this.W); go(c, 6); g.shadowBlur = 0; go('rgba(255,255,255,.85)', 2);
    g.restore();
  }

  // The cabinet: polished black with a thin gold edge (violet light in the free spins).
  private frameBack() {
    const { g } = this;
    const box = (d: number, r: number, fill: string | CanvasGradient) => { g.fillStyle = fill; g.beginPath(); g.roundRect(d, d, this.W - 2 * d, VIEW_H - 2 * d, r); g.fill(); };
    const gold = g.createLinearGradient(0, 0, this.W, VIEW_H); [[0, '#fff1bd'], [0.18, '#c98a22'], [0.38, '#ffe39a'], [0.6, '#9a5f12'], [0.82, '#ffd978'], [1, '#a86a16']].forEach(([o, c]) => gold.addColorStop(o as number, c as string));
    const body = g.createLinearGradient(0, 0, 0, VIEW_H); body.addColorStop(0, this.night ? '#3a1a6b' : this.look.body[0]); body.addColorStop(0.5, '#0b0508'); body.addColorStop(1, this.night ? '#24104a' : this.look.body[1]);
    box(0, 34, gold); box(5, 30, body); box(34, 22, gold); box(37, 20, '#050102');
  }

  // Numbered tabs on both sides of the frame, one per pay line, at the row where the line starts and ends.
  private lineTabs(on: Set<number>) {
    const { g } = this;
    if (this.lines.length > 10) return; // no room for more; the paytable shows them
    for (const side of [0, 1]) {
      const perRow: number[][] = [[], [], []];
      this.lines.forEach((l, i) => perRow[l[side ? this.reels.length - 1 : 0]].push(i));
      perRow.forEach((ids, row) => ids.forEach((id, j) => {
        const y = cy(row) + (j - (ids.length - 1) / 2) * 46; const x = side ? this.W - 20 : 20; const lit = on.has(id);
        g.font = '800 21px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillStyle = lit ? LINE_COLORS[id % LINE_COLORS.length] : on.size ? 'rgba(255,226,160,.3)' : 'rgba(255,226,160,.85)'; g.fillText(String(id + 1), x, y);
      }));
    }
  }
}
