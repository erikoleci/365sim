// Keeps the slots smooth on every phone: small tools the two engines (reelEngine.ts, boardEngine.ts) share.

/** A picture drawn once at the size it is shown, so that a frame only copies it. */
export function fit(src: CanvasImageSource, sw: number, sh: number, w: number, h: number): HTMLCanvasElement {
  let from: CanvasImageSource = src; let fw = sw; let fh = sh; const W = Math.max(1, Math.round(w)); const H = Math.max(1, Math.round(h));
  while (fw > W * 2 && fh > H * 2) { const c = canvas(fw / 2, fh / 2); c.getContext('2d')!.drawImage(from, 0, 0, c.width, c.height); from = c; fw = c.width; fh = c.height; } // halves first: a sharp small picture
  const c = canvas(W, H); const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(from, 0, 0, W, H); return c;
}
export const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
/** The light around a winning symbol. `pad` = room for it on every side, as a share of the height. */
export const GLOW = 0.16;
export function glowOf(pic: HTMLCanvasElement, color: string): HTMLCanvasElement {
  const p = Math.round(pic.height * GLOW); const c = canvas(pic.width + 2 * p, pic.height + 2 * p); const g = c.getContext('2d')!;
  g.shadowColor = color; g.shadowBlur = p * 0.8; g.shadowOffsetX = c.width * 2; for (let i = 0; i < 2; i += 1) g.drawImage(pic, p - c.width * 2, p); return c;
}

/** Canvas pixels per page pixel: as many as the screen really has (up to 3, on a slow phone 2.5), and never wider than a 4K picture. */
export const MAX_WIDTH = 3840;
export function density(lite: boolean, quality: number, width: number, screen = window.devicePixelRatio || 1) {
  return Math.min(Math.min(lite ? 2.5 : 3, Math.max(1, screen)) * quality, MAX_WIDTH / Math.max(1, width));
}

// 'slotSharp': a new name, so that every phone is measured again (the old marks were made for the coarser picture).
const KEY = 'slotSharp'; const STEPS = [1, 0.72, 0.5, 0.33];
const load = () => { try { const v = localStorage.getItem(KEY); return v !== null && STEPS[Number(v)] ? Number(v) : null; } catch { return null; } };
/**
 * Finds out how many pixels this phone can move. It is tried behind the loading screen, with real frames of the game, so already the
 * first spin runs well; later it is still watched. A slow phone gets fewer pixels, never a slower or different game. If fewer pixels
 * do not help (a screen that only shows 30 frames, for example) the full picture comes back.
 */
export class Pace {
  private step = load() ?? 0; private known = load() !== null; private sum = 0; private n = 0; private before = 0; private fixed = false; private want: number | null = null;
  get quality() { return STEPS[this.step]; }
  private save() { this.known = true; try { localStorage.setItem(KEY, String(this.step)); } catch { /* private mode */ } }
  /** One frame of the trial. 'size' = the canvas has to change, 'done' = the trial is over. */
  trial(ms: number): 'go' | 'size' | 'done' {
    this.n += 1; if (this.n > 3 && ms < 250) this.sum += ms; if (this.known) return this.n > 6 ? this.end() : 'go'; if (this.n < 16) return 'go';
    const avg = this.sum / (this.n - 3); this.sum = 0; this.n = 0;
    if (this.before && avg > this.before * 0.9) { this.step -= 1; this.fixed = true; this.save(); this.known = true; return 'size'; }
    if (avg > 19.5 && this.step < STEPS.length - 1) { this.before = avg; this.step += 1; return 'size'; }
    this.save(); return this.end();
  }
  private end(): 'done' { this.sum = 0; this.n = 0; this.before = 0; return 'done'; }
  frame(ms: number) {
    if (this.fixed || ms > 250) return; this.sum += ms; this.n += 1; if (this.n < 90) return;
    const avg = this.sum / this.n; this.sum = 0; this.n = 0;
    if (this.before && avg > this.before * 0.9) { this.want = this.step - 1; this.fixed = true; return; }
    if (avg > 23 && this.step < STEPS.length - 1) { this.before = avg; this.want = this.step + 1; } else this.before = 0;
  }
  /** Called while everything stands still: true = the size has to change. */
  settle() {
    if (this.want === null) return false; this.step = Math.max(0, this.want); this.want = null; this.sum = 0; this.n = 0; this.save(); return true;
  }
}
