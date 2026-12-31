// GREYHOUND RACES ON RECORDED VIDEOS: the clock, the chances and the odds. No database here.
//
// Every race has its own strength per trap. A video's chance follows from the strengths of the dogs that finish 1st and 2nd in it, and
// the odds come from the chances of the videos that can really be drawn - so odds x chance = RTP (give or take the small margin below) for every bet, whatever the library holds.
// The video is drawn only after betting has closed and never looks at the bets.
export const TRAPS = [1, 2, 3, 4, 5, 6, 7, 8];
export const BET_MS = 60000;      // countdown before the start
export const CLOSE_MS = 4000;     // betting closes this long before the start
export const RACE_MS = 50000;     // room for the video and the result
export const CYCLE_MS = BET_MS + RACE_MS;
export const MIN_LEN_MS = 5000;
export const MAX_LEN_MS = 44000;
export const MIN_VIDEOS = 6;
export const MIN_WINNERS = 3;     // different traps that win in the library
export const MIN_ODDS = 1.01;
export const MAX_ODDS = 999;

export const roundNo = (now = Date.now()) => Math.floor(now / CYCLE_MS);
export const startOf = (round) => round * CYCLE_MS + BET_MS;
export const bettingOpen = (round, now = Date.now()) => now >= round * CYCLE_MS && now < startOf(round) - CLOSE_MS;
export const drawAllowed = (round, now = Date.now()) => now >= startOf(round) - CLOSE_MS;
export const finishedAt = (round, picked) => startOf(round) + (picked.e - picked.s) + 700;

/** The first places of a race, best first. Bets reach down to the 4th place, so four are needed; the rest is written when it is known. */
export const validFinish = (f) => Array.isArray(f) && f.length >= 4 && f.length <= 8 && f.every((n) => TRAPS.includes(n)) && new Set(f).size === f.length;
// Bets: '3' = wins, '2-7' = 2 wins and 7 is 2nd, 'P3' = is 1st or 2nd, 'T2-7' = both are among the first four (small number first).
/** Every bet that a race with these first four pays. */
export const winningKeys = (f) => {
  const [a, b] = f; const top = f.slice(0, 4).sort((x, y) => x - y);
  return [String(a), `${a}-${b}`, `P${a}`, `P${b}`, ...top.flatMap((x, i) => top.slice(i + 1).map((y) => `T${x}-${y}`))];
};
export const validBetKey = (k) => /^P?[1-8]$/.test(k) || (/^[1-8]-[1-8]$/.test(k) && k[0] !== k[2]) || (/^T[1-8]-[1-8]$/.test(k) && k[1] < k[3]);
export const wins = (key, finish) => winningKeys(finish).includes(key);

export function libraryReady(videos) {
  return videos.length >= MIN_VIDEOS && new Set(videos.map((v) => v.finish[0])).size >= MIN_WINNERS;
}

/** videos: [{ id, file, finish, start_ms, end_ms, cover_top }] -> { pool: [{ id, f, o, s, e, c, w }], chances: { '1': p, '1-2': p, ... } }; w are whole numbers. */
export function buildRace(videos, rnd) {
  const strength = {}; TRAPS.forEach((t) => { strength[t] = 0.5 + 1.5 * rnd() ** 1.3; });
  // Who wins follows the strengths; how many films a dog wins in counts only a little (4th root), or the dog with the most films would be the
  // favourite in most races. Who comes 2nd follows the strengths of the dogs that are 2nd behind that winner in the library.
  const behind = {}; videos.forEach((v) => { (behind[v.finish[0]] ||= new Set()).add(v.finish[1]); });
  const pairOf = (v) => `${v.finish[0]}-${v.finish[1]}`;
  const same = {}; videos.forEach((v) => { same[pairOf(v)] = (same[pairOf(v)] || 0) + 1; });
  const pool = videos.map((v) => {
    const [a, b] = v.finish; const pair = strength[a] * behind[a].size ** 0.25 * (strength[b] / [...behind[a]].reduce((x, t) => x + strength[t], 0));
    return { id: Number(v.id), f: v.file, o: v.finish, s: v.start_ms, e: v.end_ms, c: v.cover_top || 0, w: Math.max(1, Math.round((pair / same[pairOf(v)]) * 1e7)) };
  });
  const total = pool.reduce((a, v) => a + v.w, 0);
  const chances = {};
  for (const v of pool) for (const k of winningKeys(v.o)) chances[k] = (chances[k] || 0) + v.w / total;
  return { pool, chances };
}

export function pickVideo(pool, randInt) {
  let r = randInt(pool.reduce((a, v) => a + v.w, 0));
  for (const v of pool) { r -= v.w; if (r < 0) return v; }
  return pool[pool.length - 1];
}

// Every bet of a race has its own small margin, up to 6% above or below, so equal chances do not show equal odds. It follows from the bet and
// its chance alone: the same for every player of the race, and on average the RTP stays the one that was set.
const MARGIN = 0.06;
const spread = (k, p) => { let h = 2166136261; for (const ch of `${k}:${p}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13; return 1 + MARGIN * ((h >>> 0) / 2147483647.5 - 1); };

/** The odds of one race at one RTP. A bet that cannot win, or would pay less than its own stake, is not offered. */
export function oddsFor(chances, rtp) {
  const out = {};
  for (const [k, p] of Object.entries(chances)) {
    const own = Math.min(rtp * spread(k, p), Math.max(rtp, 0.97)); // never pushed into a loss for the house
    const o = Math.floor((own / p) * 100 + 1e-9) / 100;
    if (p > 0 && o >= MIN_ODDS) out[k] = Math.min(o, MAX_ODDS);
  }
  return out;
}

/** The videos of the last races are left out (up to a third of the library), but only while another video still has the same 1st and 2nd:
 *  every pair of the library stays on offer in every race. */
export function freshVideos(videos, recentIds) {
  const pair = (v) => `${v.finish[0]}-${v.finish[1]}`; let left = videos;
  recentIds.slice(0, Math.floor(videos.length / 3)).forEach((id) => {
    const v = left.find((x) => Number(x.id) === id); if (!v) return;
    if (left.some((x) => x !== v && pair(x) === pair(v))) left = left.filter((x) => x !== v);
  });
  return libraryReady(left) ? left : videos;
}

/** Example odds for the preview of the super admin, the same for the whole round. No bets are taken on them. */
export function previewOdds(round, rtp) {
  let x = (round % 2147483646) + 1; const rnd = () => { x = (x * 48271) % 2147483647; return x / 2147483647; }; rnd();
  const all = TRAPS.flatMap((a) => TRAPS.filter((b) => b !== a).map((b) => ({ id: 0, file: '', finish: [a, b, ...TRAPS.filter((x) => x !== a && x !== b).sort((x, y) => ((x * a + b) % 7) - ((y * a + b) % 7)).slice(0, 2)], start_ms: 0, end_ms: 0 })));
  return oddsFor(buildRace(all, rnd).chances, rtp);
}
