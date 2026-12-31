import { WILD, SCATTER, PAYLINES, smoothLines } from './engine.js';

// The classic video slots on one engine (all the other slots play in ways of their own, see ./modelGames.js) (5 reels x 3 rows, 10 paylines). The reel strips are fixed (20 symbols per reel,
// shuffled once with a fixed seed) and the paytable is scaled so the exact return-to-player (RTP) is ~95%.
// `rtp` is the exact value, computed by enumerating every reel position (see tests/slots.test.js, which re-checks it).
// Pays are multiples of the bet of one line (total stake / 10); scatter pays are multiples of the total stake.

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// counts: { symbol: n } for one reel -> a fixed, shuffled strip.
function strip(counts, seed) {
  const list = [];
  for (const [sym, n] of Object.entries(counts)) for (let i = 0; i < n; i += 1) list.push(sym);
  const rnd = mulberry32(seed);
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rnd() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Reels 1 and 5 carry no wild (a wild there would make 5-of-a-kind far too common); reels 2-4 carry one.
// Tall games (4-5 rows) have strips of double length, still with one wild and one scatter, so that more rows do not mean more bonuses.
const reelCounts = (s, wild, x = 1) => ({
  [s[0]]: (wild ? 4 : 5) * x, [s[1]]: 4 * x, [s[2]]: 3 * x, [s[3]]: 3 * x, [s[4]]: 2 * x, [s[5]]: x, [s[6]]: x,
  ...(wild ? { [WILD]: 1 } : {}), [SCATTER]: 1,
});
const strips = (s, seed, reels = 5, x = 1) => Array.from({ length: reels }, (_, r) => strip(reelCounts(s, r >= 1 && r <= reels - 2, x), seed + r * 101));

// payShape: raw pays for [3, 4, 5] of a kind per symbol (low1..low4, high1..high3) before scaling.
// The pay for 6 and 7 of a kind (only the 6- and 7-reel games have them) doubles with every extra reel.
const payAt = (p, n) => (n <= 5 ? p[n - 3] : p[2] * 2 ** (n - 5));
const pays = (shape, scale, reels = 5) => {
  const t = {};
  Object.entries(shape).forEach(([sym, p]) => {
    t[sym] = {};
    for (let n = 3; n <= reels; n += 1) t[sym][n] = Math.round(payAt(p, n) * scale * 20) / 20;
  });
  return t;
};

const FREE_SPINS = { 3: 8, 4: 12, 5: 20, 6: 25, 7: 30 };
const SCATTER_PAY = (scale) => ({ 3: Math.round(2 * scale * 20) / 20, 4: Math.round(10 * scale * 20) / 20, 5: Math.round(50 * scale * 20) / 20, 6: Math.round(100 * scale * 20) / 20, 7: Math.round(200 * scale * 20) / 20 });

// scale: tuned so the exact RTP is ~95% (run `node scripts/tuneSlots.mjs`).
const TUNE = {
  'hot-fruits': { scale: 8.9529, rtp: 95.19 },
  'pharaoh-gold': { scale: 1.3359, rtp: 94.99 },
  'diamond-rush': { scale: 2.7808, rtp: 95.0 },
  'wild-west-gold': { scale: 1.2966, rtp: 94.99 },
  'lucky-dragon': { scale: 1.1301, rtp: 95.01 },
  'viking-fortune': { scale: 0.8617, rtp: 95.05 },
  'space-odyssey': { scale: 1.1339, rtp: 94.96 },
  'mystic-wolf': { scale: 1.301, rtp: 94.94 },
  'candy-blast': { scale: 4.319, rtp: 94.88 },
  'aztec-sun': { scale: 1.3225, rtp: 94.89 },
  'blazing-sevens': { scale: 2.5119, rtp: 94.74 },
  'fire-fruits-40': { scale: 1.0096, rtp: 95.26 },
  'mega-hot-100': { scale: 2.5312, rtp: 94.99 },
  'fruit-carnival': { scale: 2.7901, rtp: 95.22 },
  'money-rush': { scale: 2.781, rtp: 95.01 },
  'merlin-spell': { scale: 1.0238, rtp: 94.99 },
  'ocean-pearls': { scale: 1.7406, rtp: 95.15 },
  'desert-explorer': { scale: 1.3876, rtp: 95.05 },
  'golden-lady': { scale: 1.9588, rtp: 95.10 },
  'emerald-clover': { scale: 0.8514, rtp: 94.97 },
  'royal-gems': { scale: 1.3008, rtp: 94.89 },
  'jester-jackpot': { scale: 2.7659, rtp: 95.02 },
  'pirate-treasure': { scale: 1.1214, rtp: 94.98 },
  'arctic-fortune': { scale: 4.1693, rtp: 94.85 },
  'jungle-safari': { scale: 1.3401, rtp: 94.91 },
  'samurai-blade': { scale: 2.7094, rtp: 94.86 },
  'football-fever': { scale: 1.0806, rtp: 94.98 },
  'gold-miner': { scale: 0.8585, rtp: 95.03 },
  'lucky-seven-wheel': { scale: 7.8284, rtp: 95.1 },
  'night-racer': { scale: 2.7869, rtp: 94.98 },
  'boost-sevens': { scale: 2.3236, rtp: 94.78 },
  'emerald-vault': { scale: 1.5996, rtp: 95.05 },
  'royal-fruits': { scale: 2.4198, rtp: 94.93 },
  'neon-fruits': { scale: 1.5888, rtp: 95.16 },
  'wild-kingdom': { scale: 4.362, rtp: 95.03 },
  'hall-of-legends': { scale: 2.1049, rtp: 95.11 },
  'fruit-tower': { scale: 6.0009, rtp: 94.99 },
  'clover-cash': { scale: 2.344, rtp: 94.96 },
};

// Games that would otherwise share a pay shape with another game get their own: every pay is nudged by a fixed pseudo-random
// factor (seeded by `variant`, counts stay in non-decreasing order), then the scale is re-tuned so the game's RTP stays ~95%.
function perturb(shape, variant) {
  const rnd = mulberry32(variant * 7919);
  return Object.fromEntries(Object.entries(shape).map(([sym, p]) => {
    const out = []; let prev = 0;
    p.forEach((v) => { const x = Math.max(prev, Math.round(v * (0.75 + rnd() * 0.5) * 10) / 10); out.push(x); prev = x; });
    return [sym, out];
  }));
}

// `reels` (3-7, default 5) and `lineCount` (default 10) make the games differ in shape, not only in pictures.
const def = (id, o) => {
  const { scale, rtp } = TUNE[id];
  const { symbolIds, shape: baseShape, variant, reels = 5, lineCount = 10, rows = 3, ...rest } = o;
  const shape = variant ? perturb(baseShape, variant) : baseShape;
  const paylines = reels === 5 && rows === 3 && lineCount === 10 ? PAYLINES : smoothLines(reels, lineCount, rows);
  return {
    id, ...rest,
    reels, rows, paylines,
    lines: paylines.length,
    strips: strips(symbolIds, rest.seed, reels, rows > 3 ? 2 : 1),
    paytable: { ...pays(shape, scale, reels), [WILD]: pays({ w: shape[symbolIds[6]] }, scale, reels).w },
    scatterPay: SCATTER_PAY(scale),
    freeSpins: FREE_SPINS,
    rtp,
    tuneScale: scale,
  };
};

const CLASSIC = { a: [2, 5, 20], b: [2, 5, 20], c: [3, 10, 40], d: [3, 10, 40], e: [5, 25, 100], f: [10, 50, 200], g: [25, 100, 500] };
const VOLATILE = { a: [1, 3, 12], b: [1, 3, 12], c: [2, 6, 30], d: [2, 6, 30], e: [4, 20, 120], f: [12, 80, 400], g: [40, 250, 1500] };
const STEADY = { a: [2, 6, 15], b: [2, 6, 15], c: [3, 8, 25], d: [3, 8, 25], e: [5, 15, 60], f: [8, 30, 120], g: [15, 60, 300] };
const BALANCED = { a: [3, 8, 25], b: [3, 8, 25], c: [4, 12, 40], d: [4, 12, 40], e: [8, 30, 100], f: [15, 60, 250], g: [30, 150, 800] };
const shapeOf = (ids, base) => Object.fromEntries(ids.map((id, i) => [id, base['abcdefg'[i]]]));
const ids = (...s) => s;

const fruits = ids('CHERRY', 'LEMON', 'ORANGE', 'GRAPE', 'WATERMELON', 'BELL', 'SEVEN');
const pharaoh = ids('PALM', 'JAR', 'BEETLE', 'EYE', 'SNAKE', 'FALCON', 'PHARAOH');
const diamond = ids('BLUE', 'GREEN', 'YELLOW', 'PURPLE', 'RING', 'CROWN', 'DIAMOND');
const west = ids('CACTUS', 'BOOT', 'BEER', 'GUN', 'HORSE', 'COWBOY', 'GOLD');
const dragon = ids('BAMBOO', 'LANTERN', 'COOKIE', 'ENVELOPE', 'FISH', 'TIGER', 'DRAGON');
const viking = ids('RUNE', 'HORN', 'AXE', 'SHIELD', 'SHIP', 'RAVEN', 'ODIN');
const space = ids('STAR', 'MOON', 'COMET', 'SATURN', 'ROCKET', 'ALIEN', 'GALAXY');
const wolf = ids('PAW', 'FEATHER', 'ARROW', 'TOTEM', 'EAGLE', 'BEAR', 'WOLF');
const candy = ids('GUMMY', 'LOLLI', 'DONUT', 'CUPCAKE', 'ICECREAM', 'CAKE', 'CHOCO');
const aztec = ids('MASK', 'CORN', 'JAGUAR', 'SERPENT', 'TEMPLE', 'CALENDAR', 'GOLDMASK');

export const SLOT_GAMES = [
  def('hot-fruits', { reels: 3, lineCount: 5,
    name: 'Hot Fruits', tagline: 'Classic 3-reel fruit machine, 5 lines', volatility: 'Low', color: ['#7f1d1d', '#111827'], seed: 11,
    symbolIds: fruits, shape: shapeOf(fruits, CLASSIC), freeSpinMultiplier: 2, wildExpand: false,
    symbols: { CHERRY: '🍒', LEMON: '🍋', ORANGE: '🍊', GRAPE: '🍇', WATERMELON: '🍉', BELL: '🔔', SEVEN: '7️⃣', WILD: '⭐', SCATTER: '🍀' },
    scatterName: 'Clover', wildName: 'Star',
  }),
  def('fire-fruits-40', { reels: 5, lineCount: 20,
    name: "Fire Fruits 40", tagline: "Fire classic with 20 lines", volatility: "Medium", color: ["#b45309", "#1c0f05"], seed: 101, category: "Classic",
    symbolIds: ["S1", "S2", "S3", "S4", "S5", "S6", "S7"], shape: shapeOf(["S1", "S2", "S3", "S4", "S5", "S6", "S7"], BALANCED), freeSpinMultiplier: 2, wildExpand: true,
    symbols: { S1: "🍒", S2: "🍋", S3: "🍊", S4: "🍇", S5: "🍉", S6: "🍀", S7: "7️⃣", WILD: "🔥", SCATTER: "🌟" },
    scatterName: "Golden star", wildName: "Fire (expanding)",
  }),
  def('mega-hot-100', { variant: 1, reels: 5, lineCount: 40,
    name: "Mega Hot 100", tagline: "The super classic, 40 lines, frequent payouts", volatility: "Low", color: ["#7f1d1d", "#0f0f1a"], seed: 103, category: "Classic",
    symbolIds: ["S1", "S2", "S3", "S4", "S5", "S6", "S7"], shape: shapeOf(["S1", "S2", "S3", "S4", "S5", "S6", "S7"], CLASSIC), freeSpinMultiplier: 2, wildExpand: false,
    symbols: { S1: "🍒", S2: "🍋", S3: "🍊", S4: "🍇", S5: "🍉", S6: "⭐", S7: "7️⃣", WILD: "🃏", SCATTER: "💎" },
    scatterName: "Diamond", wildName: "Xhokeri",
  }),
  def('boost-sevens', { reels: 3, lineCount: 5, boost: [1, 1, 1, 1, 2, 2, 2, 3, 5, 10],
    name: 'Boost Sevens', tagline: 'Sevens with a multiplier reel up to x10', volatility: 'High', color: ['#8a0f1e', '#16040a'], seed: 211, category: 'Classic',
    symbolIds: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'], shape: shapeOf(['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'], BALANCED), freeSpinMultiplier: 2, wildExpand: false,
    symbols: { S1: '🍒', S2: '🍋', S3: '🫐', S4: '🔔', S5: '🎰', S6: '💎', S7: '7️⃣', WILD: '⭐', SCATTER: '🪙' },
    scatterName: 'Coin', wildName: 'Star',
  }),
  def('neon-fruits', { variant: 10, reels: 5, rows: 4, lineCount: 40,
    name: 'Neon Fruits', tagline: '4 rows, 40 lines of glowing fruit', volatility: 'Medium', color: ['#5b1691', '#0a0418'], seed: 229, category: 'Classic',
    symbolIds: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'], shape: shapeOf(['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'], BALANCED), freeSpinMultiplier: 3, wildExpand: true,
    symbols: { S1: '🍓', S2: '🍋', S3: '🍇', S4: '🍉', S5: '🫐', S6: '💎', S7: '7️⃣', WILD: '⭐', SCATTER: '🪙' },
    scatterName: 'Coin', wildName: 'Star (expanding)',
  }),
];

export const getSlotGame = (id) => SLOT_GAMES.find((g) => g.id === id) || null;

// What the browser may know about a game: no reel strips (they are the server's), everything the player is shown.
export const publicGame = (g) => ({
  id: g.id, name: g.name, tagline: g.tagline, volatility: g.volatility, color: g.color, symbols: g.symbols,
  rtp: g.rtp, lines: g.lines, reels: g.reels, rows: g.rows, paylines: g.paylines, paytable: g.paytable, scatterPay: g.scatterPay, freeSpins: g.freeSpins,
  category: g.category, freeSpinMultiplier: g.freeSpinMultiplier, wildExpand: g.wildExpand, scatterName: g.scatterName, wildName: g.wildName,
  ...(g.boost ? { boost: [...new Set(g.boost)].sort((a, b) => a - b) } : {}),
});
