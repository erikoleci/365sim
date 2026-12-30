// Music of the slots, made live with the Web Audio API (no files, nothing to license). Every game gets its own key, tempo and tune
// from its name, always the same for the same game. Quiet, so that the reels and the wins are heard over it.
const SONGS: number[][][] = [ // chord roots and thirds/fifths over a bar, in steps of the scale
  [[0, 3, 7], [-4, 0, 3], [3, 7, 10], [-2, 2, 5]], [[0, 4, 7], [5, 9, 12], [7, 11, 14], [5, 9, 12]], [[0, 3, 7], [5, 8, 12], [-2, 2, 5], [3, 7, 10]], [[0, 4, 7], [-3, 0, 4], [5, 9, 12], [7, 11, 14]],
];
const PATTERNS = [[0, 1, 2, 1, 3, 2, 1, 2], [0, 2, 1, 2, 0, 2, 3, 2], [0, 1, 2, 3, 2, 1, 2, 1], [0, -1, 2, 1, -1, 2, 3, 1]];
let ctx: AudioContext | null = null; let out: GainNode | null = null; let timer = 0; let next = 0; let bar = 0; let song: { root: number; beat: number; chords: number[][]; pat: number[]; wave: OscillatorType } | null = null;
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);
const hash = (s: string) => { let h = 7; for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };
function note(m: number, t: number, dur: number, type: OscillatorType, vol: number) {
  const o = ctx!.createOscillator(); const g = ctx!.createGain(); o.type = type; o.frequency.value = hz(m); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); o.connect(g).connect(out!); o.start(t); o.stop(t + dur + 0.03);
}
function schedule() {
  if (!ctx || !song || ctx.state !== 'running') return;
  if (next < ctx.currentTime) next = ctx.currentTime + 0.05; // the page slept
  while (next < ctx.currentTime + 1) {
    const { root, beat, chords, pat, wave } = song; const c = chords[bar % chords.length]; const lift = bar % 8 >= 4 ? 12 : 0;
    note(root + c[0] - 24, next, beat * 1.8, 'sine', 0.16); note(root + c[0] - 12, next + beat * 2, beat * 1.6, 'sine', 0.1);
    pat.forEach((p, i) => { if (p >= 0) note(root + (p === 3 ? c[0] + 12 : c[p]) + lift, next + i * beat * 0.5, beat * 0.55, wave, 0.032); });
    if (bar % 4 === 3) note(root + c[2] + 12, next + beat * 3, beat * 1.4, 'triangle', 0.035);
    next += beat * 4; bar += 1;
  }
}
const sleepWake = () => { if (!ctx) return; if (document.hidden) void ctx.suspend(); else void ctx.resume(); };
/** Call it from a tap: browsers allow sound only after one. A phone that refuses sound still plays the game. */
export function startSlotMusic(name: string) { try { begin(name); } catch { stopSlotMusic(); } }
function begin(name: string) {
  stopSlotMusic(); const C = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext; if (!C) return;
  const h = hash(name); song = { root: 57 + (h % 8), beat: 60 / (92 + (h >>> 4) % 34), chords: SONGS[(h >>> 9) % SONGS.length], pat: PATTERNS[(h >>> 12) % PATTERNS.length], wave: (h >>> 15) % 2 ? 'triangle' : 'sine' };
  ctx ??= new C(); void ctx.resume(); out = ctx.createGain(); out.gain.setValueAtTime(0.0001, ctx.currentTime); out.gain.linearRampToValueAtTime(0.75, ctx.currentTime + 1.2); out.connect(ctx.destination);
  bar = 0; next = ctx.currentTime + 0.08; schedule(); timer = window.setInterval(schedule, 300); document.addEventListener('visibilitychange', sleepWake);
}
export function stopSlotMusic() {
  if (timer) window.clearInterval(timer); timer = 0; song = null; document.removeEventListener('visibilitychange', sleepWake);
  if (ctx && out) { const o = out; out = null; o.gain.cancelScheduledValues(ctx.currentTime); o.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.08); window.setTimeout(() => o.disconnect(), 600); }
}
