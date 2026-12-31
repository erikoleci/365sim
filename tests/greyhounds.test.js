import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { knownFilm } from '../server/greyhounds/known.js';
import * as g from '../server/greyhounds/engine.js';

const ORDERS = ['123456', '214365', '351624', '465132', '516243', '642531', '261354', '532416', '143265', '324156', '415263', '256341'];
const lib = ORDERS.map((o, i) => ({ id: i + 1, file: `f${i}`, finish: [...o].map(Number), start_ms: 0, end_ms: 13000 }));
let seed = 7; const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
const RI = (n) => Math.floor(rnd() * n);

describe('greyhound videos: chances and odds', () => {
  it('odds x chance = RTP within 6% for every bet on offer, and the RTP on average', () => {
    let sum = 0; let n = 0;
    for (let i = 0; i < 300; i += 1) {
      const { chances } = g.buildRace(lib, rnd);
      const single = g.TRAPS.reduce((a, t) => a + (chances[t] || 0), 0); expect(single).toBeCloseTo(1, 9);
      for (const [k, o] of Object.entries(g.oddsFor(chances, 0.7))) { sum += o * chances[k]; n += 1; expect(o * chances[k]).toBeLessThanOrEqual(0.7 * 1.06 + 1e-9); expect(o * chances[k]).toBeGreaterThan(0.7 * 0.94 - 0.011 * chances[k]); }
    }
    expect(Math.abs(sum / n - 0.7)).toBeLessThan(0.005); for (const o of Object.entries(g.oddsFor(g.buildRace(lib, rnd).chances, 0.95))) expect(o[1]).toBeGreaterThan(1);
  });
  it('the video that is drawn follows the shown chances', () => {
    const { pool, chances } = g.buildRace(lib, rnd); const n = 60000; const hit = {};
    for (let i = 0; i < n; i += 1) { const v = g.pickVideo(pool, RI); hit[v.o[0]] = (hit[v.o[0]] || 0) + 1; }
    for (const t of g.TRAPS) expect(Math.abs((hit[t] || 0) / n - (chances[t] || 0))).toBeLessThan(0.01);
  });
  it('a dog that wins in no video is not on offer', () => {
    const { chances } = g.buildRace(lib.filter((v) => v.finish[0] !== 6), rnd);
    expect(g.oddsFor(chances, 0.7)['6']).toBeUndefined();
  });
  it('a bet that would pay less than its stake is not on offer', () => { const o = g.oddsFor({ 1: 0.8, 2: 0.2 }, 0.7); expect(Object.keys(o)).toEqual(['2']); expect(Math.abs(o[2] - 3.5)).toBeLessThan(0.22); });
});

describe('greyhound videos: clock and rules', () => {
  it('betting closes before the draw is allowed, with no gap and no overlap', () => {
    const r = 1000; for (let ms = 0; ms < g.CYCLE_MS; ms += 100) { const now = r * g.CYCLE_MS + ms; expect(g.bettingOpen(r, now)).toBe(!g.drawAllowed(r, now)); }
  });
  it('the longest video ends inside its own round', () => { expect(g.finishedAt(5, { s: 0, e: g.MAX_LEN_MS })).toBeLessThan(6 * g.CYCLE_MS); });
  it('bets and finishing orders', () => {
    expect(['1', '8', '1-2', '7-8'].every(g.validBetKey)).toBe(true); expect(['0', '9', '1-9', '1-1', '12', '1-2-3', '__proto__'].some(g.validBetKey)).toBe(false);
    expect(g.validFinish([3, 1, 2, 6, 5, 4])).toBe(true); expect(g.validFinish([8, 3])).toBe(true); for (const f of [[1, 1, 2, 3, 4, 5], [4], [], [1, 9], ['1', 2], 'ab']) expect(g.validFinish(f)).toBe(false);
    expect(g.wins('3', [3, 1, 2, 6, 5, 4])).toBe(true); expect(g.wins('3-1', [3, 1, 2, 6, 5, 4])).toBe(true); expect(g.wins('1-3', [3, 1, 2, 6, 5, 4])).toBe(false);
  });
  it('recent videos are left out only while their pair stays on offer', () => {
    expect(g.freshVideos(lib, [1, 2, 3, 4, 5]).length).toBe(12);
    const twin = [...lib, { ...lib[1], id: 99 }]; expect(g.freshVideos(twin, [1, 2]).map((v) => v.id)).not.toContain(2); expect(g.freshVideos(twin, [1, 2]).length).toBe(12); expect(g.freshVideos(lib.slice(0, 6), [1, 2]).length).toBe(6);
  });
});

it('preview: example odds for all eight dogs, the same during one round', () => {
  const o = g.previewOdds(1635191, 0.7); expect(g.TRAPS.every((t) => o[t] > 1)).toBe(true); expect(Object.keys(o)).toHaveLength(64); expect(g.previewOdds(1635191, 0.7)).toEqual(o);
});

it('the same videos get other odds in the next race', () => {
  const odds = Array.from({ length: 20 }, () => g.oddsFor(g.buildRace(lib, rnd).chances, 0.7)); expect(new Set(odds.map((o) => o['1'])).size).toBeGreaterThan(15);
});

describe('films known by their name', () => {
  it('the names Vimeo gives to the files', () => {
    expect(knownFilm('20261230r04 (540p).mp4')).toEqual({ finish: [6, 5, 7, 8], endMs: 37000 }); expect(knownFilm('20261229R10.mp4').finish).toEqual([2, 3, 8, 4]);
    expect(knownFilm('20261230r01 (540p).mp4')).toEqual({ skip: true }); for (const n of ['20261230r05 (540p).mp4', '4f2a9c.mp4', '', null]) expect(knownFilm(n)).toBeNull();
  });
  it('every known film has a valid order and an end that fits the game', () => {
    const all = JSON.parse(fs.readFileSync('server/greyhounds/results.json', 'utf8')); const names = Object.keys(all).filter((k) => k !== '_' && !all[k].skip); expect(names).toHaveLength(30);
    for (const n of names) { const k = knownFilm(n); expect(g.validFinish(k.finish)).toBe(true); expect(k.endMs).toBeGreaterThan(g.MIN_LEN_MS); expect(k.endMs).toBeLessThanOrEqual(g.MAX_LEN_MS); }
  });
});
