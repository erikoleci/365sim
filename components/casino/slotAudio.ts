import { artUrl } from './artUrl';
import { LOOPS } from './slotLoops';

// The recorded sound of the slots: every game has its own music, its own music for the free spins and one strip with all its effects
// (public/slots/snd/<game id>/{base,free,fx}.mp3, made by scripts/sound/make.py, which also writes slotLoops.ts).
// Only the game that is open is loaded, after its pictures. Playing a finished recording costs the phone next to nothing.
export type Cue = 'intro' | 'spin' | 'stop0' | 'stop1' | 'stop2' | 'stop3' | 'stop4' | 'win' | 'big' | 'wild' | 'scatter' | 'bonus' | 'feature';
/** Where every effect lies on the strip (start, length in seconds): the same for all games, see CUTS in make.py. */
export const CUTS: Record<Cue, [number, number]> = { intro: [0, 3.4], spin: [3.5, 1.1], stop0: [4.7, 0.4], stop1: [5.2, 0.4], stop2: [5.7, 0.4], stop3: [6.2, 0.4], stop4: [6.7, 0.4], win: [7.2, 1.5], big: [8.8, 6], wild: [14.9, 1.3], scatter: [16.3, 1.3], bonus: [17.7, 3.2], feature: [21, 1.4] };
const VOLUME: Record<string, number> = { intro: 0.8, spin: 0.4, stop: 0.55, win: 0.75, big: 0.95, wild: 0.6, scatter: 0.75, bonus: 0.9, feature: 0.65 };
const MUSIC = 0.5; const LEAD = 0.5; // the recordings have half a second more on both sides: the loop is cut inside them
type Kind = 'base' | 'free';

let ctx: AudioContext | null = null; let bus: GainNode | null = null; // the music goes through `bus`, so that big moments can push it back
let game = ''; let fx: AudioBuffer | null = null; let songs: Partial<Record<Kind, AudioBuffer>> = {}; let want: Kind | null = null; let on = false;
let now: { kind: Kind; src: AudioBufferSourceNode; gain: GainNode } | null = null; let long: AudioBufferSourceNode | null = null; const lastAt: Partial<Record<Cue, number>> = {};

const context = () => { if (!ctx) { const C = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext; if (!C) return null; ctx = new C(); bus = ctx.createGain(); bus.connect(ctx.destination); } return ctx; };
const decode = (c: AudioContext, data: ArrayBuffer) => new Promise<AudioBuffer>((ok, bad) => { void c.decodeAudioData(data, ok, bad)?.catch?.(bad); }); // the old way with callbacks: every iPhone knows it
async function fetchSound(c: AudioContext, id: string, name: string) {
  for (let n = 0; ; n += 1) {
    try { const r = await fetch(artUrl(`/slots/snd/${id}/${name}.mp3`)); if (!r.ok) throw new Error(String(r.status)); return await decode(c, await r.arrayBuffer()); } catch (e) { if (n >= 2 || game !== id) throw e; await new Promise((ok) => setTimeout(ok, 1500 * (n + 1))); }
  }
}
const asleep = () => { if (!ctx) return; if (document.hidden) void ctx.suspend(); else if (on) void ctx.resume(); };

/** A slot opens. `failed` is called when it has no recordings (or they do not come): the caller then plays the small live music. */
export function openSlotAudio(id: string, failed?: () => void) {
  closeSlotAudio(); const c = LOOPS[id] ? context() : null; if (!c) { failed?.(); return; }
  game = id; document.addEventListener('visibilitychange', asleep);
  void (async () => {
    try {
      const a = await fetchSound(c, id, 'fx'); if (game !== id) return; fx = a;
      const b = await fetchSound(c, id, 'base'); if (game !== id) return; songs.base = b; follow();
      const f = await fetchSound(c, id, 'free'); if (game !== id) return; songs.free = f; follow();
    } catch { if (game === id && !songs.base) failed?.(); }
  })();
}
export function closeSlotAudio() {
  game = ''; want = null; on = false; document.removeEventListener('visibilitychange', asleep); hush(0.12); try { long?.stop(); } catch { /* over */ } long = null; fx = null; songs = {};
  const c = ctx; if (c) window.setTimeout(() => { if (!game && c.state === 'running') void c.suspend(); }, 500);
}
function hush(secs: number) { if (!now || !ctx) return; const { src, gain } = now; now = null; const t = ctx.currentTime; try { gain.gain.cancelScheduledValues(t); gain.gain.setTargetAtTime(0.0001, t, secs / 3); src.stop(t + secs * 1.6); } catch { /* over */ } }
function follow() {
  const c = ctx; if (!c || !bus || !on || !want) return; const kind: Kind = songs[want] ? want : 'base'; const buffer = songs[kind]; if (!buffer || now?.kind === kind) return;
  hush(0.7); const src = c.createBufferSource(); const gain = c.createGain(); const secs = LOOPS[game][kind === 'base' ? 0 : 1]; src.buffer = buffer; src.loop = true; src.loopStart = LEAD; src.loopEnd = LEAD + secs;
  const t = c.currentTime; gain.gain.setValueAtTime(0.0001, t); gain.gain.linearRampToValueAtTime(MUSIC, t + 0.7); src.connect(gain).connect(bus); src.start(t, LEAD); now = { kind, src, gain };
}
/** From a tap (browsers allow sound only after one), or when the player turns the sound on or off. */
export function playSlotAudio(yes: boolean) { on = yes; if (yes) { const c = context(); void c?.resume(); follow(); } else { hush(0.1); try { long?.stop(); } catch { /* over */ } long = null; } }
export function slotMusic(kind: Kind) { want = kind; follow(); }
/** Plays one effect of the open game. False = it has none (yet), the caller plays its own small sound. */
export function cue(name: Cue): boolean {
  const c = ctx; if (!on || !fx || !c || !bus) return false; if (c.state !== 'running') return true;
  const t = c.currentTime; const again = name.startsWith('stop') ? 0.03 : name === 'spin' ? 0.12 : 0.35; if (t - (lastAt[name] ?? -9) < again) return true; lastAt[name] = t;
  try {
    const [from, secs] = CUTS[name]; const src = c.createBufferSource(); const gain = c.createGain(); src.buffer = fx; gain.gain.value = VOLUME[name.replace(/\d/, '')]; src.connect(gain).connect(c.destination);
    if (name === 'big' || name === 'bonus' || name === 'intro') { try { long?.stop(); } catch { /* over */ } long = src; const g = bus.gain; g.cancelScheduledValues(t); g.setTargetAtTime(0.22, t, 0.08); g.setTargetAtTime(1, t + secs * 0.8, 0.4); } // the music steps back
    src.start(t, from, secs);
  } catch { return false; } return true;
}
