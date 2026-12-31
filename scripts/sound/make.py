# Composes and records the sound of every slot (see specs.py): python3 scripts/sound/make.py public/slots/snd [ids...], then check.py.
# Needs: pip install tinysoundfont numpy scipy, ffmpeg, and the free instrument bank GeneralUser GS 2.0.3 as gu.sf2 beside this file
# (github.com/mrbumpy409/GeneralUser-GS; its licence allows any use, private or commercial). All tunes are made here, none is quoted.
import sys, os, json, random, hashlib, subprocess
import numpy as np, tinysoundfont as ts
from scipy.signal import fftconvolve, butter, sosfilt
from specs import *
SR = 32000; HERE = os.path.dirname(os.path.abspath(__file__)); GM = {n: i for i, n in enumerate(json.load(open(HERE + '/names.json')))}
syn = ts.Synth(samplerate=SR, gain=-3); BANK = syn.sfload(HERE + '/gu.sf2')
def render(prog, notes, secs, drum=False):
    """notes: (start s, length s, midi, velocity 0-1) -> stereo"""
    syn.sounds_off(); n = int(secs * SR); out = np.zeros((n, 2), np.float32); ch = 9 if drum else 0
    syn.program_select(ch, BANK, 0, prog, drum)
    ev = []
    for t, d, m, v in notes: a = int(t * SR); ev += [(a, 1, int(m), int(max(1, min(127, v * 127)))), (int((t + d) * SR), 0, int(m), 0)]
    ev.sort(key=lambda e: (e[0], e[1])); at = 0
    for a, on, m, v in ev + [(n, 0, None, 0)]:
        a = min(a, n)
        if a > at: out[at:a] = np.frombuffer(syn.generate(a - at), np.float32).reshape(-1, 2); at = a
        if m is None: break
        if on: syn.noteon(ch, m, v)
        else: syn.noteoff(ch, m)
    syn.sounds_off(); syn.generate(256); return out
_r = np.random.default_rng(1); _n = int(1.8 * SR); IR = (_r.standard_normal((_n, 2)) * np.exp(-np.arange(_n) / SR * 3.6)[:, None]).astype(np.float32); IR[:int(.012 * SR)] = 0; IR = sosfilt(butter(1, [180, 5200], 'band', fs=SR, output='sos'), IR, axis=0); IR /= np.sqrt((IR ** 2).sum(0))
def wet(x, a): return x + a * np.stack([fftconvolve(x[:, i], IR[:, i])[:len(x)] for i in (0, 1)], 1) if a else x
def pan(x, p): return x * np.array([min(1, 1 - p), min(1, 1 + p)], np.float32)
rms = lambda x: float(np.sqrt((x ** 2).mean()) + 1e-9)
def level(x, target, top=.89): # a target loudness, soft at the peaks
    x = x * (target / rms(x)); return np.tanh(x / top) * top
def noise(secs, lo, hi, rng): return sosfilt(butter(2, [lo, min(hi, SR / 2 - 100)], 'band', fs=SR, output='sos'), rng.standard_normal((int(secs * SR), 2)), axis=0).astype(np.float32)
RANGE = {'glockenspiel': 84, 'music_box': 79, 'celesta': 79, 'piccolo': 82, 'whistle': 79, 'tuba': 50, 'bassoon': 58, 'cello': 57, 'trombone': 60, 'french_horn': 64, 'baritone_sax': 57, 'church_organ': 67, 'tubular_bells': 67, 'fretless_bass': 55, 'lead_8_bass__lead': 60, 'choir_aahs': 67, 'distortion_guitar': 64, 'overdriven_guitar': 66, 'electric_guitar_muted': 64, 'taiko_drum': 50, 'viola': 62, 'electric_guitar_jazz': 66, 'tenor_sax': 65, 'xylophone': 79, 'tinkle_bell': 84}
SUST = ('string', 'choir', 'pad', 'voice', 'organ', 'synth_s', 'violin', 'viola', 'cello', 'flute', 'horn', 'trumpet', 'trombone', 'tuba', 'sax', 'oboe', 'clarinet', 'bassoon', 'lead', 'shanai', 'bagpipe', 'fiddle', 'accordion', 'harmonica', 'whistle', 'ocarina', 'recorder', 'shaku', 'brass', 'piccolo')
GAIN = {'bagpipe': .55, 'shanai': .6, 'whistle': .55, 'lead_1_square': .5, 'lead_2_sawtooth': .5, 'lead_3_calliope': .6, 'lead_4_chiff': .65, 'lead_5_charang': .5, 'lead_6_voice': .7, 'distortion_guitar': .55, 'overdriven_guitar': .55, 'accordion': .7, 'xylophone': .8, 'church_organ': .7, 'harpsichord': .8, 'pizzicato_strings': 1.3, 'kalimba': 1.3, 'synth_brass_1': .6, 'synth_brass_2': .6}

class Song:
    def __init__(s, g, st, rng, root, bpm, bars, lead, second, hot):
        s.g, s.st, s.rng, s.root, s.bars, s.hot = g, st, rng, root, bars, hot; s.lead, s.second = lead, second
        s.step = 60 / bpm / 4 * (1.0 if st['sig'] != 12 else 1.12); s.sig = st['sig']; s.bar = s.step * s.sig; s.len = s.bar * bars
        p1 = rng.choice(st['prog']); p2 = rng.choice([p for p in st['prog'] if p != p1]); s.prog = [(p1 if (b // 4) % 4 != 2 else p2)[b % 4] for b in range(bars)]
        s.compi = rng.choice(st['compi']); s.bassi = rng.choice(st['bassi']); s.tracks = []; s.motifs = []
    def deg(s, d, scale=None): sc = scale or s.st['harm']; o, i = divmod(d, len(sc)); return s.root + 12 * o + sc[i]
    def chord(s, b): d = s.prog[b]; return [s.deg(d + k) for k in (0, 2, 4)]
    def near(s, m, target): return m + 12 * round((target - m) / 12)
    def tune(s, center):
        """A melody with a shape: one idea (A), its answer, another idea (B), and back."""
        r, st = s.rng, s.st; mel = [m for o in range(-3, 5) for m in [s.root + 12 * o + x for x in st['mel']]]; mel.sort()
        beat = 4 if s.sig in (16, 12) and s.sig == 16 else 6 if s.sig == 12 and st['drums'] in ('jig', 'tabor', 'palmas') else 4
        strong = [0, 6, 10] if s.sig == 14 else list(range(0, s.sig, beat))
        def idea():
            on = []; dens = st['dens'] * (1.15 if s.hot else 1)
            for k in range(2 * s.sig):
                q = k % s.sig; p = .9 if q == 0 else .72 if q in strong else dens if q % 2 == 0 else dens * .22
                if k >= 2 * s.sig - 3: p *= .25
                if r.random() < p: on.append(k)
            if len(on) < 4: on = sorted(set(on + [0, strong[1], s.sig, s.sig + strong[-1]]))
            x = r.choice([0, 1, 2]); shape = []
            for _ in on: shape.append(x); x += r.choice([-1, -1, 1, 1, 1, -2, 2, 0, r.choice([3, -3])]); x = max(-4, min(6, x))
            return on, shape
        A, B, C = idea(), idea(), idea(); plan = [A, A, B, A, C, C, B, A]; s.motifs = [A, B, C]; notes = []; base = min(range(len(mel)), key=lambda i: abs(mel[i] - center))
        for ph in range(s.bars // 2):
            on, shape = plan[ph % 8]; on = list(on); lift = [0, 0, 1, 0, 2, 2, 1, 0][ph % 8]
            for j, (k, x) in enumerate(zip(on, shape)):
                b = ph * 2 + k // s.sig; i = base + x + lift + (r.choice([0, 0, 1, -1]) if ph % 2 and j > len(on) // 2 else 0); m = mel[i]
                if k % s.sig in strong or j == len(on) - 1: # the strong beats stand on the chord
                    c = [n + 12 * o for n in s.chord(b) for o in range(-4, 5)]; ok = [n for n in c if (n - s.root) % 12 in st['mel']] or c; m = min(ok, key=lambda n: (abs(n - m), n))
                nxt = on[j + 1] if j + 1 < len(on) else 2 * s.sig; d = min(nxt - k, 10); notes.append([ph * 2 * s.bar + k * s.step, d * s.step * .92, m, .78 + .14 * (k % s.sig in strong) + r.uniform(-.05, .05)])
        return notes
    def add(s, inst, notes, vol, p=0., wetness=None, drum=False): s.tracks.append((inst, notes, vol, p, s.st['wet'] if wetness is None else wetness, drum))
    def compose(s):
        r, st = s.rng, s.st; low = st['low']; t = lambda b, k: (b * s.sig + k) * s.step; swing = s.step * .33 if st['drums'] in ('swing', 'twist') else 0
        sw = lambda b, k: t(b, k) + (swing if k % 4 == 2 else 0)
        c = RANGE.get(s.lead, 74); mel = s.tune(c); s.melody = mel
        half = s.bars // 2 * s.bar; s.add(s.lead, mel, .3, -.08)
        c2 = RANGE.get(s.second, 71); alt = []
        if s.bars > 8 or s.hot: # the second voice: a third below in the second half, and little answers in the first
            sc = sorted(s.root + 12 * o + x for o in range(-3, 5) for x in st['mel'])
            for a, d, m, v in mel:
                if a >= half: i = min(range(len(sc)), key=lambda q: abs(sc[q] - m)); alt.append([a, d, s.near(sc[i - 2], c2), v * .75])
            for b in range(1, s.bars // 2, 2): alt += [[t(b, s.sig - 4 + i), s.step * 1.4, s.near(s.chord(b)[(i + b) % 3], c2), .6] for i in range(0, 4, 1 if st['dens'] > .5 else 2)]
        if alt: s.add(s.second, alt, .17, .35)
        comp = []; kind = st['comp']; pc = 60 if 'guitar' in s.compi or kind in ('chug', 'pulse') else 67; pc += low // 2
        for b in range(s.bars):
            ch = [s.near(n, pc) for n in s.chord(b)]; up = sorted(ch); hit = lambda k, d, v, ns=None: comp.extend([sw(b, k) + i * (.012 if 'guitar' in s.compi or 'harp' in s.compi else 0), d * s.step, n, v] for i, n in enumerate(ns or up))
            run = up + [up[0] + 12]
            if kind == 'arp8': pat = [0, 1, 2, 3, 2, 1, 2, 1]; [comp.append([t(b, k * 2), s.step * 3, run[pat[k % 8]], .55]) for k in range(s.sig // 2)]
            elif kind == 'arp16': pat = r.pat if hasattr(r, 'pat') else [0, 2, 1, 3, 0, 1, 2, 3]; [comp.append([t(b, k), s.step * 1.3, run[pat[k % 8]], .5 + .12 * (k % 4 == 0)]) for k in range(s.sig)]
            elif kind == 'off': [hit(k, 1.4, .55) for k in range(2, s.sig, 4)]
            elif kind == 'ost': [comp.append([t(b, k), s.step * 2, n, .55 + .1 * (k == 0)]) for k, n in zip((0, 3, 4, 6, 8, 11, 12, 14), (run[0], run[2], run[1], run[2], run[3], run[2], run[1], run[2]))]
            elif kind == 'boom': [hit(k, 1.6, .55) for k in (range(2, s.sig, 4) if s.sig == 16 else (2, 4, 8, 10))]
            elif kind == 'pulse': [hit(k, 1.5, .6 if k % 8 == 0 else .42, up[:2]) for k in range(0, s.sig, 2)]
            elif kind == 'chug': [hit(k, 1.2, .62, [up[0] - 12, up[0] - 5]) for k in (0, 2, 3, 6, 8, 10, 11, 14)]
            elif kind == 'mont': [hit(k, 1.3, .6) for k in (0, 3, 6, 8, 11, 14)]
            elif kind == 'funk': [hit(k, .8, .6 if k % 4 else .45) for k in (2, 5, 7, 10, 13, 15)]
            elif kind == 'strum': [hit(k, 2.4, v) for k, v in ((0, .66), (3, .4), (4, .5), (6, .6), (9, .42), (10, .5))]
            elif kind == 'strum7': [hit(k, 1.8, v) for k, v in ((0, .66), (3, .42), (6, .58), (8, .4), (10, .56), (12, .42))]
            elif kind == 'comp': [hit(k, 1.6, .5) for k in r.choice([(0, 6), (2, 10), (6, 14), (0, 10)])]
            elif kind == 'shuffle': [hit(k, 1.5, .55, [up[0], up[2] + (2 if k % 8 >= 4 else 0)]) for k in range(0, s.sig, 2)]
            elif kind == 'bossa': [hit(k, 1.8, .5) for k in ((0, 3, 6, 10, 13) if b % 2 else (0, 4, 7, 10, 14))]
            elif kind == 'waltz': [hit(k, 3, .5) for k in (4, 8)]
            elif kind == 'block': [hit(k, 5, .5) for k in (0, 6)]
            elif kind == 'sparse': [comp.append([t(b, k), s.step * 5, run[r.randrange(4)] + r.choice([0, 12]), .5]) for k in r.choice([(0, 7), (3, 10), (6,), (2, 6, 12)])]
        s.add(s.compi, comp, .17, .22 if s.lead != s.compi else -.3)
        bass = []; kb = st['bass']; bc = 40
        for b in range(s.bars):
            ch = s.chord(b); R = s.near(ch[0], bc); F = s.near(ch[2], bc - 2); n2 = s.near(s.chord((b + 1) % s.bars)[0], bc); half_ = s.sig // 2
            P = {'oct': [(k, 1.6, R + (12 if k % 4 else 0)) for k in range(0, s.sig, 2)], 'pedal': [(0, s.sig * .9, s.near(s.root, bc))] + ([(half_ + 2, 3, F)] if b % 2 else []), 'long': [(0, half_ + 1, R), (half_ + 2, half_ - 3, F if b % 2 else R)], 'two': [(k, 3, R if i % 2 == 0 else F) for i, k in enumerate(range(0, s.sig, 6 if s.sig == 12 else 4))],
                 'root8': [(k, 1.6, R) for k in range(0, s.sig, 2)], 'pulse8': [(k, 1.3, R) for k in range(0, s.sig, 2)], 'tumbao': [(0, 2, R), (3, 3, F), (6, 5, R + 12 if b % 2 else F), (12, 3, n2)], 'offbass': [(k, 1.6, R) for k in range(2, s.sig, 4)],
                 'synco': [(0, 2, R), (3, 2, R), (6, 2, F), (10, 2, R + 12), (12, 2, F)], 'walk': [(0, 3.6, R), (4, 3.6, s.near(ch[1], bc)), (8, 3.6, F), (12, 3.6, n2 + r.choice([1, -1, 2]))], 'three': [(0, 3.6, R if b % 2 == 0 else F)]}[kb]
            bass += [[sw(b, k), d * s.step, m, .8 if k == 0 else .68] for k, d, m in P if k < s.sig]
        s.add(s.bassi, bass, .27, 0, .04)
        if st['pad']: s.add(st['pad'], [[t(b, 0), s.bar * .98, s.near(n, 60), .5] for b in range(s.bars) for n in s.chord(b)], .12, 0)
        dr = []; D = dict(DRUMS[st['drums']]); vel = {'X': .95, 'x': .7, 'o': .38}
        if s.hot and D: D[70 if 70 not in D else 54] = ('oxox' * 4); D[36] = D.get(36, 'X.......X.......')
        for b in range(s.bars):
            for m, pat in D.items(): dr += [[sw(b, k) + r.uniform(0, .004), .12, m, vel[pat[k]] * r.uniform(.92, 1)] for k in range(s.sig) if k < len(pat) and pat[k] in vel]
            if D and b % 8 == 7: dr += [[t(b, s.sig - 4 + i), .1, m, .5 + .1 * i] for i, m in enumerate((48, 47, 45, 41))]
        if D and (s.hot or st['drums'] not in ('soft', 'brush', 'heart', 'shaker', 'timp')): dr.append([0, 1.2, 49, .6])
        if dr: s.add(st['kit'], dr, .27 if D else .1, 0, .06 if st['wet'] < .2 else .14, True)
        return s
    def record(s):
        """Two rounds are played and the second is kept, so that the echo of the end already lies under the beginning."""
        L = int(round(s.len * SR)); mix = np.zeros((2 * L, 2), np.float32)
        for inst, notes, vol, p, w, drum in s.tracks:
            two = [[a + k * s.len, d, m, v] for k in (0, 1) for a, d, m, v in notes]; x = render(inst if drum else GM[inst], two, 2 * L / SR, drum)
            loud = x[np.abs(x).max(1) > 1e-3]; 
            if not len(loud): raise SystemExit(f'{s.g["id"]}: {inst} is silent')
            x = x * (vol * .42 * (1 if drum else GAIN.get(inst, 1)) / max(rms(loud), 1e-4)); mix += wet(pan(x, p), w)
        air = s.st['air']
        if air:
            q = np.random.default_rng(s.rng.randrange(1 << 30)); N = np.arange(2 * L) / SR; lfo = lambda n, ph: .5 + .5 * np.sin(2 * np.pi * n * N / s.len + ph) # whole waves per round: no seam
            one = {'wind': (250, 900, .05), 'sea': (200, 1600, .045), 'forest': (3000, 8000, .008), 'space': (80, 400, .06), 'rain': (2500, 9000, .02), 'lab': (300, 600, .02), 'sparkle': (6000, 12000, .008)}[air]
            n = noise(s.len + 1.1, one[0], one[1], q)[:L + SR]; f = np.linspace(0, 1, SR)[:, None]; n[:SR] = n[:SR] * np.sqrt(f) + n[L:L + SR] * np.sqrt(1 - f); n = np.concatenate([n[:L], n[:L]]); mix += (n / rms(n) * one[2] * (.25 + .75 * lfo(3 if air == 'sea' else 2, 1.)[:, None])).astype(np.float32)
            if air in ('forest', 'lab', 'sparkle'):
                k = [[s.rng.uniform(0, s.len), .5, s.rng.choice([84, 88, 91, 96]), .4] for _ in range(6)]; x = render(GM['bird_tweet' if air == 'forest' else 'fx_3_crystal' if air == 'sparkle' else 'fx_8_scifi'], [[a + z * s.len, d, m, v] for z in (0, 1) for a, d, m, v in k], 2 * L / SR); mix += wet(x * .02 / max(rms(x), 1e-4), .3)
        return mix[L:2 * L]

# ---- effects: one strip per game, always cut at the same places (components/casino/slotAudio.ts knows them) ---------------------
CUTS = dict(intro=(0, 3.4), spin=(3.5, 1.1), stop0=(4.7, .4), stop1=(5.2, .4), stop2=(5.7, .4), stop3=(6.2, .4), stop4=(6.7, .4), win=(7.2, 1.5), big=(8.8, 6.0), wild=(14.9, 1.3), scatter=(16.3, 1.3), bonus=(17.7, 3.2), feature=(21.0, 1.4)); FXLEN = 22.6
MAT = { # stop (drum notes), spin noise band, click instruments
 'wood': ((76, 77, 63), (300, 2500), 'xylophone'), 'metal': ((56, 81, 53), (1500, 7000), 'tubular_bells'), 'glass': ((81, 80, 53), (3000, 11000), 'glockenspiel'), 'drum': ((41, 45, 47), (120, 900), 'timpani'), 'laser': ((37, 39, 80), (800, 9000), 'lead_1_square'),
 'candy': ((75, 76, 39), (1200, 6000), 'music_box'), 'coin': ((53, 81, 56), (2500, 9000), 'glockenspiel'), 'bubble': ((78, 79, 75), (400, 1500), 'blown_bottle'), 'water': ((79, 78, 64), (250, 1300), 'marimba'), 'bell': ((53, 80, 81), (2000, 8000), 'celesta'), 'engine': ((36, 37, 57), (70, 600), 'synth_brass_1')}
def effects(g, st, song, rng):
    out = np.zeros((int(FXLEN * SR), 2), np.float32); mat = MAT[g['mat']]; mel = sorted(song.root + 12 * o + x for o in range(-2, 5) for x in st['mel']); at = lambda m: min(range(len(mel)), key=lambda i: abs(mel[i] - m)); q = np.random.default_rng(rng.randrange(1 << 30))
    ch = [song.near(n, 67) for n in song.chord(0)]; up = sorted(ch); lead, second, hero = g['lead'], g['second'], g['freelead']; step = song.step
    def put(name, parts, target, w=.2, extra=None):
        a, d = CUTS[name]; n = int(d * SR); x = np.zeros((n, 2), np.float32)
        for inst, notes, vol, *dr in parts: y = render(inst if dr else GM[inst], notes, d, bool(dr)); x += y * (vol / max(np.abs(y).max(), 1e-4)) * (1 if dr else GAIN.get(inst, 1))
        if extra is not None: e = min(n, len(extra)); x[:e] += extra[:e]
        x = wet(x, w); f = int(.09 * SR); x[-f:] *= np.linspace(1, 0, f)[:, None]; x[:64] *= np.linspace(0, 1, 64)[:, None]; pk = np.abs(x).max(); x = np.tanh(x * (target / pk) * 1.15) / 1.15; i = int(a * SR); out[i:i + n] += x
    def sweep(d, lo, hi, rise=True):
        N = int(d * SR); x = np.zeros((N, 2), np.float32); parts = 6 # noise that climbs (or falls) through the bands
        for k in range(parts): b = k if rise else parts - 1 - k; f0 = lo * (hi / lo) ** (b / parts); f1 = lo * (hi / lo) ** ((b + 1.4) / parts); y = noise(d, f0, f1, q)[:N]; c = (k + .5) / parts * N; x += y / rms(y) * np.exp(-((np.arange(N) - c) / (N / parts * 1.1)) ** 2)[:, None]
        return x
    A = song.motifs[0]; c = RANGE.get(lead, 74); base = at(c); head = [mel[min(len(mel) - 1, base + x)] for x in A[1][:5]]; hk = [min(k, 14) * step for k in A[0][:5]]
    put('intro', [(lead, [[.1 + a, .5, m, .85] for a, m in zip(hk, head)] + [[.1 + hk[-1] + .35, 1.4, song.near(up[0], c), .9]], .5), (second, [[.1 + hk[-1] + .35, 1.5, song.near(n, RANGE.get(second, 70)), .7] for n in up], .3), (st['kit'], [[0, 1.5, 49, .5], [.1 + hk[-1] + .35, .5, mat[0][0], .8]], .3, 1)], .75, .32)
    n = 8 + rng.randrange(5); d = 1.0 / n; run = [mel[at(72) + (rng.choice([0, 2, 4]) + k) % 9] for k in range(n)]; put('spin', [(mat[2], [[k * d, d * 1.2, song.near(m, RANGE.get(mat[2], 72)), .5 + .03 * k] for k, m in enumerate(run)], .22), (st['kit'], [[k * d, .05, rng.choice(mat[0]), .5] for k in range(n)], .16, 1)], .42, .08, sweep(1.1, *mat[1]) * .05)
    for k in range(5): put(f'stop{k}', [(st['kit'], [[0, .1, mat[0][k % 3], .9], [.012, .1, rng.choice([36, 41, 37, 77]), .8]], .6, 1), (mat[2], [[.004, .2, song.near(mel[at(60 + rng.randrange(4)) + k], 60 + (12 if mat[2] in ('glockenspiel', 'music_box', 'celesta') else 0) + k), .8]], .4)], .6, .06)
    put('win', [(lead, [[k * .11, .3, m, .85] for k, m in enumerate([song.near(up[k % 3], c) + (12 if k >= 3 else 0) for k in rng.choice([(0, 1, 2, 3), (0, 2, 1, 3), (1, 2, 3, 4), (2, 0, 1, 3)])])], .5), (mat[2], [[.11 * k, .5, song.near(n, RANGE.get(mat[2], 74)) + 12, .7] for k, n in enumerate(up)], .3), (st['kit'], [[0, .2, mat[0][0], .7], [.33, .3, mat[0][1], .8]], .3, 1)], .62, .2)
    sec = song.step * 4; sec = max(.36, min(.62, sec)); prog = [song.prog[0], 3 % len(st['harm']), 4, song.prog[0]]; fan = []; cho = []; ba = []; hc = RANGE.get(hero, 72)
    B = song.motifs[1][1]
    for i, dg in enumerate(prog):
        cc = [song.deg(dg + k) for k in (0, 2, 4)]; t0 = i * sec * 2
        cho += [[t0, sec * 2 * .95 if i < 3 else 2.2, song.near(x, 64), .75] for x in cc]; ba += [[t0 + k * sec / 2, sec * .45, song.near(cc[0], 40), .85] for k in range(4 if i < 3 else 1)]
        if i < 3: fan += [[t0 + k * sec / 2, sec * .5, song.near(cc[(B[k % len(B)] + k) % 3], hc) + (12 if k == 3 else 0), .9] for k in range(4)]
        else: fan += [[t0, 2.0, song.near(cc[0], hc) + 12, .95], [t0, 2.0, song.near(cc[2], hc), .8]]
    T = 6 * sec; hits = [[k * sec, .2, 36, .95] for k in range(6)] + [[k * sec + sec / 2, .1, 38, .5] for k in range(6)] + [[T - .4 + k * .05, .06, 38, .4 + .07 * k] for k in range(8)] + [[0, 2, 49, .8], [T, 2.4, 49, 1], [T, .5, 36, 1], [T, .4, mat[0][0], .9]]
    put('big', [(hero, fan, .5), ('brass_section' if hero != 'brass_section' and st['mel'] is not JAP else 'string_ensemble_1', cho, .3), (song.bassi, ba, .35), (mat[2], [[T + k * .09, .5, song.near(up[k % 3], 84) + 12 * (k // 3 % 2), .6] for k in range(10)], .25), (st['kit'], hits, .4, 1)], .8, .22)
    put('wild', [(second, [[k * .055, .5, mel[min(len(mel) - 1, at(RANGE.get(second, 70)) + k * rng.choice([1, 2]))], .8] for k in range(6)], .45), ('reverse_cymbal', [[0, .6, 60, .5]], .12), (st['kit'], [[.33, .4, mat[0][1], .9]], .4, 1)], .6, .3)
    five = song.near(up[2], 79); put('scatter', [('tubular_bells' if mat[2] != 'tubular_bells' else 'vibraphone', [[0, 1.1, five, .9]], .4), (mat[2], [[0, .5, song.near(up[0], 84), .8], [.09 + rng.random() * .05, .6, song.near(up[1], 84), .8], [.2, .8, five + 12, .9]], .4), (st['kit'], [[0, .3, mat[0][2], .8]], .3, 1)], .66, .34)
    k = 14 + rng.randrange(6); gliss = [[.02 + i * (1.5 / k), .3, mel[min(len(mel) - 1, at(60) + i)], .45 + .4 * i / k] for i in range(k)]
    put('bonus', [(hero, [[1.6, 1.4, song.near(n, hc), .95] for n in up], .45), (second if 'choir' not in second else 'orchestral_harp', gliss, .4), ('timpani', [[i * .1, .1, 45, .3 + .04 * i] for i in range(15)] + [[1.6, 1, song.near(up[0], 45), 1]], .3), (st['kit'], [[1.6, 1.4, 49, 1], [1.6, .3, mat[0][0], .9]], .35, 1)], .78, .3, sweep(1.6, *mat[1]) * .035)
    put('feature', [(mat[2], [[i * .07, .3, mel[at(72) + (i * 3) % 7], .8] for i in range(rng.randrange(5, 9))], .4), (st['kit'], [[0, .2, mat[0][0], 1], [.14, .2, mat[0][2], .8], [.45, .4, mat[0][1], .9]], .45, 1)], .62, .25, sweep(1.0, *mat[1], rise=rng.random() < .5) * .07)
    return out

def save(x, path, kbps, mono=False):
    if mono: x = x.mean(1, keepdims=True)
    p = subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', str(x.shape[1]), '-i', '-', '-c:a', 'libmp3lame', '-b:a', f'{kbps}k', path], input=np.clip(x, -1, 1).astype(np.float32).tobytes()); assert p.returncode == 0
def ring(x): s = int(.5 * SR); return np.concatenate([x[-s:], x, x[:s]]) # half a second more on both sides: the loop is cut inside, where the coder's silence is not

def make(g, out, taken):
    seed = int(hashlib.md5(g['id'].encode()).hexdigest()[:8], 16); st = STYLES[g['style']]; rng = random.Random(seed)
    root = 53 + rng.randrange(12)
    while (g['style'], root) in taken: root = 53 + (root - 52) % 12 # games of one style never share a key
    taken.add((g['style'], root)); bars = 16; barlen = 60 / g['bpm'] / 4 * st['sig']
    if barlen * 16 > 38: bars = 12 if False else 8
    a = Song(g, st, rng, root, g['bpm'], bars, g['lead'], g['second'], False).compose(); up = rng.choice([2, 3, 5])
    b = Song(g, st, rng, root + (up if root + up < 66 else up - 12), g['bpm'] * 1.1, 8, g['freelead'], g['lead'] if g['lead'] != g['freelead'] else g['second'], True).compose()
    d = f'{out}/{g["id"]}'; os.makedirs(d, exist_ok=True); A = level(a.record(), .085); B = level(b.record(), .1); F = effects(g, st, a, rng)
    save(ring(A), d + '/base.mp3', 64); save(ring(B), d + '/free.mp3', 64); save(F, d + '/fx.mp3', 56, True)
    sig = [round((n[2] - a.root)) for n in a.melody]
    return dict(base=round(len(A) / SR, 5), free=round(len(B) / SR, 5)), dict(id=g['id'], style=g['style'], key=root % 12, bpm=g['bpm'], tune=sig, onsets=[round(n[0] / a.step) for n in a.melody], rms=rms(A), peak=float(np.abs(A).max()))
if __name__ == '__main__':
    out = sys.argv[1]; part, of = (int(v) for v in os.environ.get('PART', '0/1').split('/')); only = sys.argv[2:]; taken = set(); info = {}; facts = []
    for i, g in enumerate(GAMES):
        if (only and g['id'] not in only) or i % of != part:
            seed = int(hashlib.md5(g['id'].encode()).hexdigest()[:8], 16); root = 53 + random.Random(seed).randrange(12) # keep the keys the same in every run
            while (g['style'], root) in taken: root = 53 + (root - 52) % 12
            taken.add((g['style'], root)); continue
        info[g['id']], f = make(g, out, taken); facts.append(f); print(g['id'], info[g['id']], flush=True)
    json.dump([info, facts], open(f'{HERE}/info{part}.json', 'w'))
