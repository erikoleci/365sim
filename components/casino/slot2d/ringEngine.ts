// The rings of "Royal Rings": three golden wheels around one star, seen from the front with their centre at the lower edge. Of every
// wheel five places lie above the edge; together they make five rays. It knows the same words as the board (boardEngine.ts), and like it
// only shows what the server's round says.
import { canvas as makeCanvas, fit, glowOf, Pace } from './pace';
import { mix } from './boardEngine';
import type { Cell, WinShown } from './boardEngine';

const PLACES = 10; const SHOWN = 5; const STEP = (2 * Math.PI) / PLACES; const RADII = [0.83, 0.545, 0.3]; const SIZE = [0.3, 0.245, 0.17]; // outer, middle, inner
const LINE = ['#ffd34d', '#4dd8ff', '#ff7ac2', '#9dff8a', '#ffb15a'];
interface Options { color: [string, string]; lite: boolean; captions: Record<string, string>; onStop?: (ring: number, symbols: string[]) => void }
interface Ring { list: string[]; pos: number; v: number; phase: 'idle' | 'spin' | 'stop'; from: number; to: number; t: number; d: number; done?: () => void }

export class Rings {
  private g: CanvasRenderingContext2D; private raf = 0; private last = 0; private clock = 0; private dead = false; private dirty = true; private half = false; private speed = 1;
  private W = 1; private H = 1; private R = 1; private cx = 0; private cy = 0; private rings: Ring[]; private names: string[]; private pace = new Pace(); private trying: (() => void) | null = null;
  private ready = new Map<string, HTMLCanvasElement>(); private plate: HTMLCanvasElement | null = null; private star: HTMLCanvasElement | null = null; private gems: HTMLCanvasElement[][] = []; private wins: WinShown[] = []; private marked = new Set<string>(); private winAt = 0; private waits: { t: number; done: () => void }[] = [];

  constructor(private canvas: HTMLCanvasElement, private pics: Record<string, HTMLImageElement | HTMLCanvasElement>, grid: string[][], private o: Options) {
    this.g = canvas.getContext('2d')!; this.names = Object.keys(pics).filter((n) => /^S\d$/.test(n));
    this.rings = grid.map((l) => ({ list: this.around(l), pos: 0, v: 0, phase: 'idle', from: 0, to: 0, t: 0, d: 0 })); this.resize(); this.raf = requestAnimationFrame(this.tick);
  }
  private any() { return this.names[Math.floor(Math.random() * this.names.length)]; }
  /** The five places above the edge, and five below it that nobody sees at rest. */
  private around(top: string[]) { return [...top, ...Array.from({ length: PLACES - SHOWN }, () => this.any())]; }
  destroy() { this.dead = true; this.trying?.(); cancelAnimationFrame(this.raf); this.rings.forEach((r) => { r.done?.(); }); this.waits.splice(0).forEach((w) => w.done()); }
  setSpeed(s: number) { this.speed = s; } setSwap() { /* one set of pictures */ }
  wait(ms: number) { return new Promise<void>((done) => { if (this.dead) done(); else this.waits.push({ t: ms / 1000 / this.speed, done }); }); }

  resize() {
    const k = Math.min(this.o.lite ? 1.25 : 2, window.devicePixelRatio || 1) * this.pace.quality; const w = this.canvas.clientWidth || 800; const h = this.canvas.clientHeight || 450; const f = Math.min(1, 2400 / (w * k));
    this.W = this.canvas.width = Math.round(w * k * f); this.H = this.canvas.height = Math.round(h * k * f); this.R = Math.min(this.W / 2 / 0.985, this.H * 0.93); this.cx = this.W / 2; this.cy = Math.min(this.H, this.H / 2 + this.R / 2) - this.R * 0.05;
    this.ready.clear(); this.paint(); this.dirty = true;
    for (const n of Object.keys(this.pics)) for (let i = 0; i < 3; i += 1) this.pic(n, i, false);
  }
  private pic(name: string, ring: number, glow: boolean): HTMLCanvasElement | null {
    const key = `${name}${ring}${glow}`; const had = this.ready.get(key); if (had) return had; const p = this.pics[name]; if (!p) return null; const z = Math.round(SIZE[ring] * this.R);
    const out = glow ? glowOf(this.pic(name, ring, false)!, '#ffe27a') : fit(p, 'naturalWidth' in p ? p.naturalWidth : p.width, 'naturalHeight' in p ? p.naturalHeight : p.height, z, z); this.ready.set(key, out); return out;
  }
  /** Everything that never moves, drawn once: the sky disc, the rays, the golden wheels (only their jewels turn), the edge, the star. */
  private paint() {
    const { R, cx, cy } = this; const dark = this.o.color[1]; const light = this.o.color[0]; this.plate = makeCanvas(this.W, this.H); const g = this.plate.getContext('2d')!;
    g.save(); g.beginPath(); g.rect(0, 0, this.W, cy + R * 0.05); g.clip();
    const f = g.createRadialGradient(cx, cy, 0, cx, cy, R); f.addColorStop(0, 'rgba(255,240,170,.95)'); f.addColorStop(0.2, mix(light, '#ffffff', 0.25)); f.addColorStop(1, mix(dark, light, 0.35)); g.fillStyle = f; g.beginPath(); g.arc(cx, cy, R * 0.985, 0, 7); g.fill(); g.strokeStyle = '#ffe08a'; g.lineWidth = R * 0.012; g.stroke();
    for (let i = 0; i < SHOWN; i += 1) this.ray(g, i, 'rgba(255,255,255,.5)', 'rgba(255,255,255,.1)');
    this.gems = RADII.map((rad, i) => {
      const r = rad * R; const w = SIZE[i] * R * 0.62; const ring = (lw: number, c: string | CanvasGradient) => { g.strokeStyle = c; g.lineWidth = lw; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.stroke(); };
      const gold = g.createRadialGradient(cx, cy, r - w / 2, cx, cy, r + w / 2); [[0, '#8a4d08'], [0.12, '#ffe794'], [0.3, '#d9961f'], [0.5, '#fff1b8'], [0.7, '#d9961f'], [0.9, '#ffe794'], [1, '#7a4206']].forEach(([o, x]) => gold.addColorStop(o as number, x as string));
      ring(w, 'rgba(20,6,40,.55)'); ring(w * 0.92, gold); ring(w * 0.5, mix(dark, light, [0.15, 0.4, 0.7][i])); ring(w * 0.38, mix(dark, light, [0.3, 0.6, 0.95][i]));
      return ['#ff8fc8', '#fff6c9'].map((c) => { const z = Math.max(3, Math.round(w * 0.2)); const q = makeCanvas(z, z); const k = q.getContext('2d')!; k.fillStyle = c; k.beginPath(); k.arc(z / 2, z / 2, z / 2 - 0.5, 0, 7); k.fill(); return q; });
    });
    g.restore(); g.fillStyle = '#ffd97a'; g.beginPath(); g.roundRect(cx - R * 0.985, cy + R * 0.028, R * 1.97, R * 0.022, R * 0.011); g.fill(); // the golden edge below
    const z = Math.ceil(R * 0.44); this.star = makeCanvas(z, z); const q = this.star.getContext('2d')!; q.translate(z / 2, z / 2); q.shadowColor = '#fff3b0'; q.shadowBlur = R * 0.06; q.fillStyle = '#ffd34f'; q.beginPath(); for (let k = 0; k < 16; k += 1) { const a = (k * Math.PI) / 8; const d = R * (k % 2 ? 0.055 : k % 4 ? 0.1 : 0.15); q.lineTo(Math.cos(a) * d, Math.sin(a) * d); } q.closePath(); q.fill();
  }
  private ray(g: CanvasRenderingContext2D, i: number, from: string, to: string) {
    const { R } = this; g.save(); g.translate(this.cx, this.cy); g.rotate(Math.PI + (i + 0.5) * STEP); const l = g.createLinearGradient(R * 0.12, 0, R * 0.97, 0); l.addColorStop(0, from); l.addColorStop(1, to); g.fillStyle = l; g.beginPath(); g.moveTo(R * 0.12, 0); g.lineTo(R * 0.96, -R * 0.13); g.lineTo(R * 0.96, R * 0.13); g.fill(); g.restore();
  }
  private spot(ring: number, place: number) { const a = Math.PI + (place + 0.5) * STEP; const r = RADII[ring] * this.R; return { x: this.cx + Math.cos(a) * r, y: this.cy + Math.sin(a) * r }; }

  clear() { this.wins = []; this.marked.clear(); this.dirty = true; }
  set(grid: string[][]) { this.rings.forEach((r, i) => { r.list = this.around(grid[i]); r.pos = 0; r.phase = 'idle'; r.done?.(); r.done = undefined; }); this.clear(); }
  start() { this.clear(); this.rings.forEach((r) => { r.phase = 'spin'; r.v = 0; r.t = 0; }); }
  warm(): Promise<void> { return new Promise((ok) => { this.start(); this.trying = () => { this.trying = null; this.rings.forEach((r) => { r.phase = 'idle'; r.pos = 0; }); this.dirty = true; ok(); }; }); }
  /** The rings stop from the outside to the inside; they turn against each other. */
  async stop(grid: string[][]) {
    await Promise.all(this.rings.map(async (r, i) => {
      await this.wait(120 + i * 380); if (this.dead) return;
      const dir = i % 2 ? -1 : 1; r.list = this.around(grid[i]); r.pos = ((r.pos % PLACES) + PLACES) % PLACES; const extra = 4 + ((dir > 0 ? PLACES - r.pos : r.pos) % PLACES); r.from = dir > 0 ? -extra : extra; r.to = 0; r.pos = r.from; r.t = 0; r.d = 0.62 / this.speed; r.phase = 'stop';
      await new Promise<void>((done) => { r.done = done; }); if (!this.dead) this.o.onStop?.(i, grid[i]);
    })); this.dirty = true;
  }
  /** One ring moves on by one place. */
  async turn(grid: string[][], ring: number) {
    this.clear(); await this.wait(250); if (this.dead) return; const r = this.rings[ring]; r.list = this.around(grid[ring]); r.from = -1; r.pos = -1; r.to = 0; r.t = 0; r.d = 0.55 / this.speed; r.phase = 'stop'; await new Promise<void>((done) => { r.done = done; }); this.dirty = true;
  }
  show(wins: WinShown[], more: Cell[] = []) { this.wins = wins; this.winAt = this.clock; this.marked = new Set([...wins.flatMap((w) => w.cells), ...more].map(([c, r]) => `${c}-${r}`)); this.dirty = true; }

  private tick = (now: number) => {
    if (this.dead) return; this.raf = requestAnimationFrame(this.tick); const ms = this.last ? now - this.last : 0; const dt = Math.min(0.05, ms / 1000); this.last = now; this.clock += dt; const moving = this.rings.some((r) => r.phase !== 'idle');
    if (this.trying) { const what = this.pace.trial(ms); if (what === 'size') this.resize(); else if (what === 'done') this.trying(); } else if (moving) this.pace.frame(ms); else if (this.pace.settle()) this.resize();
    this.waits = this.waits.filter((w) => { w.t -= dt; if (w.t <= 0) w.done(); return w.t > 0; });
    this.rings.forEach((r, i) => {
      if (r.phase === 'spin') { r.v = Math.min(9, r.v + dt * 40); r.pos += r.v * dt * (i % 2 ? -1 : 1) * this.speed; }
      else if (r.phase === 'stop') { r.t += dt; const u = Math.min(1, r.t / r.d); const e = u < 1 ? 1 + 1.9 * (u - 1) ** 3 + 0.9 * (u - 1) ** 2 : 1; r.pos = r.from + (r.to - r.from) * e; if (u >= 1) { r.pos = 0; r.phase = 'idle'; const d = r.done; r.done = undefined; d?.(); } }
    });
    this.half = !this.half; if (moving || this.dirty || (this.half && this.marked.size)) { this.dirty = false; this.draw(); }
  };

  private draw() {
    const { g, R, cx, cy } = this; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.W, this.H); const any = this.marked.size > 0; const t = this.clock - this.winAt; const beat = 0.5 + 0.5 * Math.sin(t * 7);
    if (this.plate) g.drawImage(this.plate, 0, 0); const floor = cy + R * 0.03;
    this.wins.forEach((w) => { const i = w.cells[0]?.[1]; if (i === undefined) return; g.globalAlpha = 0.35 + 0.35 * beat; this.ray(g, i, LINE[i % LINE.length], `${LINE[i % LINE.length]}66`); g.globalAlpha = 1; });
    this.rings.forEach((r, i) => { for (let k = 0; k < PLACES * 2; k += 1) { const a = Math.PI + ((k + 0.5) / 2 + r.pos) * STEP; const y = cy + Math.sin(a) * RADII[i] * R; if (y > floor) continue; const q = this.gems[i][k % 2]; g.drawImage(q, cx + Math.cos(a) * RADII[i] * R - q.width / 2, y - q.height / 2); } });
    g.save(); g.beginPath(); g.rect(0, 0, this.W, floor); g.clip();
    const lit: [number, number, string][] = [];
    this.rings.forEach((r, i) => r.list.forEach((s, k) => {
      const at = k + r.pos; const place = ((at % PLACES) + PLACES) % PLACES; if (place > SHOWN - 0.1 && place < PLACES - 0.9) return; const p = this.spot(i, place > SHOWN + 1 ? place - PLACES : place); const z = this.pic(s, i, false); if (!z) return;
      if (any && r.phase === 'idle' && this.marked.has(`${i}-${k}`)) { lit.push([i, k, s]); return; }
      g.globalAlpha = any && r.phase === 'idle' ? 0.55 : 1; g.drawImage(z, p.x - z.width / 2, p.y - z.height / 2); g.globalAlpha = 1;
    }));
    if (this.star) { g.translate(cx, cy); g.rotate(this.clock * 0.25); g.drawImage(this.star, -this.star.width / 2, -this.star.height / 2); }
    g.restore();
    lit.forEach(([i, k, s]) => { const p = this.spot(i, k); const z = this.pic(s, i, false)!; const h = this.pic(s, i, true)!; const q = 1.08 + 0.07 * beat; g.globalAlpha = 0.5 + 0.5 * beat; g.drawImage(h, p.x - (h.width * q) / 2, p.y - (h.height * q) / 2, h.width * q, h.height * q); g.globalAlpha = 1; g.drawImage(z, p.x - (z.width * q) / 2, p.y - (z.height * q) / 2, z.width * q, z.height * q); });
  }
}
