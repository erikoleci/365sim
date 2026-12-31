// The 110 games of ./models.js and ./models2.js. `t` is the factor that brings a game's natural return to about 95% (measured by
// `node scripts/tuneModels.mjs`); like in every slot the super admin's profile decides what is really paid.
// A game that is not in READY is a draft (its pictures are not finished): only the super admin sees and can open it.
import { PAY, smoothLines, PAYLINES, playModelRound, TIERS, MODELS } from './models.js';
import { TUNE } from './modelTune.js';

const READY = new Set(`honey-meadow sushi-drop flower-market marble-olympus roman-arena night-express maharaja-palace flamenco-fire fisherman-bay cocktail-beach
  bank-robbers steam-city dino-valley storm-chasers retro-diner disco-nights vinyl-club vampire-manor ghost-hotel butterfly-garden crystal-swan fox-forest
  detective-street royal-kitchen eagle-castle wine-cellar deep-submarine golden-bull midas-palace gold-forge golden-koi karat-24 jelly-town lollipop-land cookie-village ice-cream-drop jelly-pop bubble-reef balloon-party
  fire-ice-7 chrome-777 royal-diamond-7 rock-stage chocolate-river thousand-nights mad-laboratory
  kulshedra zana-e-maleve syri-i-kalter kalaja-e-arte black-hole dragon-forge time-machine glass-breaker twin-worlds monster-hunt treasure-map magnet-mania sky-kingdom sweet-candy-storm olympus-empire
  pharaoh-gold diamond-rush wild-west-gold lucky-dragon viking-fortune space-odyssey mystic-wolf candy-blast aztec-sun blazing-sevens fruit-carnival money-rush merlin-spell ocean-pearls desert-explorer golden-lady emerald-clover royal-gems jester-jackpot pirate-treasure arctic-fortune jungle-safari samurai-blade football-fever gold-miner lucky-seven-wheel night-racer emerald-vault royal-fruits wild-kingdom hall-of-legends fruit-tower clover-cash
  juicy-777-3d candy-reels-3d gummy-bear-party donut-heaven candy-gold-rush piggy-fortune rainbow-sevens golden-fruits juice-splash gem-pop lucky-gifts sugar-kingdom giant-777 royal-rings fluffy-giants jackpot-tower`.split(/\s+/));

// Pay shapes: [first count, ..., last count] per symbol, in stakes, before tuning.
const FLAT = [[1, 2.5, 6], [1, 2.5, 6], [1.3, 3.5, 9], [1.5, 4, 11], [2, 6, 18], [3, 9, 30], [5, 15, 60]];
const MID = [[1, 3, 9], [1.1, 3.2, 10], [1.4, 4, 14], [1.8, 5.5, 20], [2.6, 9, 36], [4, 16, 80], [8, 36, 200]];
const STEEP = [[1, 3, 10], [1, 3, 12], [1.2, 4, 18], [1.6, 6, 30], [2.5, 12, 70], [5, 28, 180], [10, 70, 600]];
// Stretches a shape over the counts of a game (3 to 6 reels, or the sizes of a group).
const spread = (shape, counts, t) => Object.fromEntries(PAY.map((s, i) => {
  const [a, b, c] = shape[i]; const n = counts.length;
  return [s, Object.fromEntries(counts.map((k, j) => { const u = n === 1 ? 1 : j / (n - 1); const v = u <= 0.5 ? a * (b / a) ** (u * 2) : b * (c / b) ** (u * 2 - 1); return [k, Number((v * t).toFixed(5))]; }))];
}));
const EVEN = [20, 19, 17, 14, 11, 8, 6]; const LOW = [24, 21, 18, 13, 9, 6, 4]; const WIDE = [17, 16, 15, 14, 13, 11, 9];
const FREE = { 3: 8, 4: 10, 5: 15 };
const COINS = [[0.5, 34], [1, 28], [1.5, 14], [2, 10], [3, 6], [5, 3.2], [10, 1.2], ['MINI', 1.6], ['MINOR', 0.7], ['MAJOR', 0.16]];
const JACKPOTS = { MINI: 10, MINOR: 30, MAJOR: 100, GRAND: 500 };

// What every game of a model has in common.
const BASE = {
  cluster: { reels: 7, shape: [7, 7, 7, 7, 7, 7, 7], pays: 'cluster', wild: 1.6, special: 0.9, freeSpins: FREE, weights: WIDE, pay: MID },
  ways: { reels: 5, shape: [4, 4, 4, 4, 4], pays: 'ways', wild: 3, wildReels: [1, 2, 3], special: 2.6, freeSpins: FREE, weights: EVEN, pay: MID },
  diamond: { reels: 5, shape: [3, 4, 5, 4, 3], pays: 'ways', wild: 3.2, wildReels: [1, 2, 3], special: 3, freeSpins: FREE, weights: EVEN, pay: MID },
  coins: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 3, wildReels: [1, 2, 3], special: 15, respinCoin: 70, coins: COINS, jackpots: JACKPOTS, weights: EVEN, pay: MID },
  shifting: { reels: 6, pays: 'ways', wild: 2.6, wildReels: [1, 2, 3, 4], special: 2.4, freeSpins: FREE, weights: EVEN, pay: MID },
  wheel: { reels: 3, shape: [1, 1, 1], pays: 'lines', lineCount: 1, wild: 9, special: 14, specialReels: [2], weights: EVEN, pay: MID, wheel: [1, 2, 1, 3, 1, 5, 2, 1, 10, 2, 3, 25] },
  walking: { reels: 6, shape: [4, 4, 4, 4, 4, 4], pays: 'lines', lineCount: 30, wild: 1.5, wildReels: [2, 3, 4, 5], special: 2.2, freeSpins: FREE, weights: EVEN, pay: MID },
  both: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 10, bothWays: true, wildExpand: true, wild: 2.2, wildReels: [1, 2, 3], special: 3, freeSpins: FREE, weights: EVEN, pay: MID },
  collect: { reels: 5, shape: [5, 5, 5, 5, 5], pays: 'lines', lineCount: 25, wild: 3, wildReels: [1, 2, 3], special: 2.2, freeSpins: FREE, need: 4, maxLevel: 4, weights: EVEN, pay: MID },
  pick: { reels: 5, shape: [4, 4, 4, 4, 4], pays: 'lines', lineCount: 30, wild: 3.4, wildReels: [1, 2, 3], special: 3, prizes: [2, 2, 3, 3, 4, 5, 6, 8, 10, 15, 25, 60], weights: EVEN, pay: MID },
  blast: { reels: 8, shape: [8, 8, 8, 8, 8, 8, 8, 8], pays: 'cluster', wild: 1.6, special: 0.5, maxMult: 10, weights: WIDE, pay: MID },
};
Object.assign(BASE, {
  heads: { reels: 7, shape: [7, 7, 7, 7, 7, 7, 7], pays: 'cluster', wild: 1.8, special: 3.1, need: 7, bonusSpins: 7, freeMult: 2, weights: WIDE, pay: MID },
  flight: { reels: 5, shape: [4, 4, 4, 4, 4], pays: 'lines', lineCount: 30, wild: 2, wildReels: [1, 2, 3, 4], special: 2.6, freeSpins: FREE, flight: 140, weights: EVEN, pay: MID },
  bubbles: { reels: 5, shape: [4, 4, 4, 4, 4], pays: 'ways', wild: 3, wildReels: [1, 2, 3], special: 2.6, freeSpins: FREE, bubble: 220, bubbles: [[2, 60], [3, 25], [5, 11], [10, 4]], weights: EVEN, pay: MID },
  castle: { reels: 5, shape: [4, 4, 4, 4, 4], pays: 'lines', lineCount: 30, wild: 3, wildReels: [1, 2, 3], special: 2.8, freeSpins: FREE, need: 3, maxMult: 13, weights: EVEN, pay: MID },
  hole: { reels: 5, shape: [4, 4, 4, 4, 4], pays: 'ways', wild: 3, wildReels: [1, 2, 3], special: 1, maxMult: 8, weights: EVEN, pay: MID },
  forge: { reels: 5, shape: [5, 5, 5, 5, 5], pays: 'cluster', tiers: [3, 4, 5, 6, 8], wild: 0.7, special: 0.8, weights: [16, 16, 16, 16, 15, 12, 8], pay: [[1, 2, 5], [1.5, 3, 8], [2.5, 5, 14], [5, 10, 30], [12, 25, 80], [35, 80, 260], [120, 300, 1200]] },
  ages: { reels: 5, shape: [4, 4, 4, 4, 4], pays: 'ways', wild: 3, wildReels: [1, 2, 3], special: 2.6, freeSpins: { 3: 8, 4: 12, 5: 16 }, weights: EVEN, pay: MID },
  glass: { reels: 5, shape: [4, 4, 4, 4, 4], pays: 'ways', wild: 2.6, wildReels: [1, 2, 3], special: 2, freeSpins: FREE, ladder: [1, 2, 3, 5, 8], freeLadder: [2, 4, 6, 10, 15], weights: EVEN, pay: MID },
  twin: { reels: 6, shape: [3, 3, 3, 3, 3, 3], pays: 'lines', twin: true, wild: 5, wildReels: [1, 4], special: 3, freeSpins: FREE, weights: EVEN, pay: MID },
  monster: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 4, wildReels: [1, 2, 3], special: 4, freeSpins: { 3: 8, 4: 10, 5: 12 }, need: 5, prizes: [5, 15, 40, 150], weights: EVEN, pay: MID },
  map: { reels: 5, shape: [4, 4, 4, 4, 4], pays: 'lines', lineCount: 30, wild: 3.4, wildReels: [1, 2, 3], special: 3, prizes: [1, 1, 1, 2, 2, 2, 3, 3, 4, 5, 6, 8, 12, 100], weights: EVEN, pay: MID },
  magnet: { reels: 7, shape: [7, 7, 7, 7, 7, 7, 7], pays: 'cluster', wild: 1, special: 0.45, weights: WIDE, pay: MID },
  sky: { reels: 5, pays: 'ways', wild: 2.6, wildReels: [1, 2, 3], special: 2.6, freeSpins: { 3: 6, 4: 8, 5: 10 }, weights: EVEN, pay: MID },
  storm: { reels: 8, shape: [8, 8, 8, 8, 8, 8, 8, 8], pays: 'cluster', wild: 0.9, special: 0.75, bonusSpins: 10, ladder: [1, 2, 3, 5], weights: WIDE, pay: MID },
  empire: { reels: 8, shape: Array(8).fill(10), pays: 'cluster', tiers: [8, 10, 13, 18, 26], wild: 1.2, special: 0, giant: 150, bonusSpins: 5, bolts: [[2, 40], [3, 26], [5, 17], [10, 10], [25, 4.5], [50, 1.8], [100, 0.7]], weights: [30, 25, 17, 11, 7, 4, 2.5], pay: MID },
  giant: { reels: 3, shape: [1, 1, 1], pays: 'lines', lineCount: 1, wild: 7, special: 5, specialReels: [1], chance: 420, bonusSpins: 7, weights: [22, 19, 16, 13, 11, 9, 7], pay: [[1, 1, 3], [1, 1, 4], [1, 1, 6], [1, 1, 9], [1, 1, 14], [1, 1, 28], [1, 1, 77]] },
  rings: { reels: 3, shape: [5, 5, 5], pays: 'lines', fixed: [0, 1, 2, 3, 4].map((r) => [r, r, r]), wild: 6, wildReels: [1, 2], special: 3.4, turn: 300, freeSpins: { 3: 6, 4: 8, 5: 12 }, weights: [22, 19, 16, 13, 10, 8, 6], pay: [[1, 1, 3], [1, 1, 4], [1, 1, 6], [1, 1, 9], [1, 1, 16], [1, 1, 34], [1, 1, 100]] },
  mega: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 2.6, wildReels: [1, 2, 3], special: 2.6, mega: 130, megaWeights: [20, 19, 17, 14, 11, 8, 5, 4, 3], freeSpins: { 3: 6, 4: 8, 5: 10 }, weights: EVEN, pay: MID },
  tower: { reels: 3, shape: [3, 3, 3], pays: 'lines', fixed: [[1, 1, 1], [0, 0, 0], [2, 2, 2], [0, 1, 2], [2, 1, 0]], wild: 6, wildReels: [1, 2], special: 2.6, lift: 620, prizes: [2, 3, 5, 8, 12, 20, 35, 60, 120, 500], weights: [22, 19, 16, 13, 10, 8, 6], pay: [[1, 1, 3], [1, 1, 4], [1, 1, 6], [1, 1, 9], [1, 1, 16], [1, 1, 34], [1, 1, 100]] },
  book: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 10, wild: 2, wildReels: [1, 2, 3], special: 3, freeSpins: FREE, weights: EVEN, pay: STEEP },
  lock: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 2, wildReels: [1, 2, 3], special: 3, freeSpins: FREE, freeMult: 2, weights: EVEN, pay: MID },
  shots: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 2, wildReels: [1, 2, 3], special: 3, freeSpins: FREE, shot: 260, shotFree: 800, hits: [2, 4], weights: EVEN, pay: MID },
  linked: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 2, wildReels: [1, 2, 3], special: 2.6, freeSpins: FREE, links: [[2, 78], [3, 15], [4, 5], [5, 1.6], [6, 0.4]], linksFree: [[3, 70], [4, 21], [5, 7], [6, 2]], weights: EVEN, pay: MID },
  split: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'ways', wild: 2.6, wildReels: [1, 2, 3], special: 3, freeSpins: FREE, cut: 300, weights: EVEN, pay: MID },
  swap: { reels: 7, pays: 'lines', lineCount: 25, wild: 2, wildReels: [1, 2, 3, 4, 5], special: 2, freeSpins: { 3: 6, 4: 8, 5: 12 }, swap: 300, weights: EVEN, pay: MID },
  sticky: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 2.4, wildReels: [1, 2, 3, 4], special: 3, freeSpins: { 3: 7, 4: 9, 5: 12 }, weights: EVEN, pay: STEEP },
  purge: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 2.4, wildReels: [1, 2, 3], special: 3, freeSpins: FREE, weights: EVEN, pay: STEEP },
  nudge: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 10, wild: 2.6, wildReels: [1, 2, 3], special: 3, freeSpins: FREE, freeMult: 2, nudge: 260, nudgeFree: 700, weights: EVEN, pay: FLAT },
  wheels: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 2.8, wildReels: [1, 2, 3], special: 4.2, wheel: [3, 5, 8, 4, 10, 3, 15, 5, 25, 4, 8, 100], weights: EVEN, pay: MID },
  cash: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 4, wildReels: 'last', special: 8, need: 3, bonusSpins: 6, cash: [[0.5, 40], [1, 28], [2, 16], [3, 8], [5, 5], [10, 2.2], [25, 0.6], [100, 0.08]], weights: EVEN, pay: MID },
  mystery: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 2, wildReels: [1, 2, 3], special: 3, freeSpins: FREE, veil: 280, weights: EVEN, pay: MID },
  spots: { reels: 5, shape: [4, 4, 4, 4, 4], pays: 'lines', lineCount: 30, wild: 2.4, wildReels: [1, 2, 3], special: 2.2, freeSpins: FREE, top: 10, weights: EVEN, pay: MID },
  multiwild: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 3.2, wildReels: [1, 2, 3], special: 3, freeSpins: FREE, times: [[2, 60], [3, 28], [5, 12]], timesFree: [[3, 60], [5, 32], [10, 8]], weights: EVEN, pay: MID },
  anywhere: { reels: 7, pays: 'lines', lineCount: 25, wild: 2, wildReels: [1, 2, 3, 4, 5], special: 2, freeSpins: { 3: 6, 4: 8, 5: 12 }, freeMult: 2, weights: EVEN, pay: MID },
  shuffle: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 3, wildReels: [1, 2, 3], special: 3, freeSpins: FREE, freeMult: 2, mix: 300, weights: EVEN, pay: STEEP },
  stampede: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 2, wildReels: [1, 2, 3], special: 3, freeSpins: { 3: 6, 4: 8, 5: 12 }, run: 110, weights: EVEN, pay: MID },
  kicks: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 3, wildReels: [1, 2, 3], wildExpand: false, special: 4, goal: 560, prizes: [2, 4, 8, 16, 32, 64, 128], weights: EVEN, pay: MID },
  combo: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 3, wildReels: [1, 2, 3], special: 3.4, gears: [1, 2, 3, 5, 8, 12], weights: EVEN, pay: MID },
  heroes: { reels: 5, shape: [3, 3, 3, 3, 3], pays: 'lines', lineCount: 20, wild: 2, wildReels: [1, 2, 3], special: 3, freeSpins: { 3: 7, 4: 9, 5: 12 }, help: 180, weights: EVEN, pay: MID },
});
const THREE = [[1, 1, 1], [0, 0, 0], [2, 2, 2], [0, 1, 2], [2, 1, 0]]; const THREE_PAY = [[1, 1, 3], [1, 1, 4], [1, 1, 6], [1, 1, 9], [1, 1, 16], [1, 1, 34], [1, 1, 100]]; // three reels: one step per symbol
const TWIN_LINES = [[1, 1, 1], [0, 0, 0], [2, 2, 2], [0, 1, 2], [2, 1, 0]]; // of each side
const def = (id, model, name, tagline, volatility, color, category, icons, names, more = {}) => {
  const o = { ...BASE[model], ...more }; if (o.wildReels) o.wildReels = o.wildReels === 'last' ? [o.reels - 1] : o.wildReels.filter((c) => c < o.reels); const { rtp, t } = TUNE[id] ?? { rtp: 95, t: 1 };
  const counts = o.pays === 'cluster' ? o.tiers ?? TIERS : o.twin ? [3] : Array.from({ length: o.reels - 2 }, (_, i) => i + 3);
  const paylines = o.pays !== 'lines' ? [] : o.fixed ? o.fixed : o.twin ? [...TWIN_LINES, ...TWIN_LINES] : o.lineCount === 1 ? [Array(o.reels).fill(0)] : o.reels === 5 && o.shape[0] === 3 && o.lineCount === 10 ? PAYLINES : smoothLines(o.reels, o.lineCount, o.shape[0]);
  const times = (v) => Number((v * t).toFixed(5));
  const g = {
    ...o, id, model, name, tagline, volatility, color, category, draft: !READY.has(id), rtp,
    symbols: Object.fromEntries([...PAY, 'WILD', 'SCATTER'].map((k, i) => [k, icons[i]])), wildName: names[0], scatterName: names[1],
    ...(o.twin ? { half: TWIN_LINES } : {}), paytable: spread(o.pay, counts, t), paylines, lines: paylines.length || 1,
    ...(o.cash ? { cash: o.cash.map(([v, w]) => [times(v), w]) } : {}), ...(o.coins ? { coins: o.coins.map(([v, w]) => [typeof v === 'number' ? times(v) : v, w]), jackpots: Object.fromEntries(Object.entries(o.jackpots).map(([k, v]) => [k, times(v)])) } : {}),
    ...(o.wheel ? { wheel: o.wheel.map(times) } : {}), ...(o.prizes ? { prizes: o.prizes.map(times) } : {}),
  };
  g.play = (rng) => playModelRound(g, rng);
  return g;
};
const A = 'Adventure'; const C = 'Classic'; const F = 'Fantasy'; const S = 'Sport';

export const MODEL_GAMES = [
  // the older games: once all of them played alike, now each has a way of its own (./models3.js). `refit` = not a new game
  def('pharaoh-gold', 'book', "Pharaoh's Gold", 'The book chooses a symbol that opens over whole reels', 'High', ['#e0952a', '#3a1a5a'], F, ['🌴', '🏺', '🪲', '👁️', '🐍', '🦅', '👑', '☀️', '📖'], ['Sun', 'Book'], { refit: true }),
  def('diamond-rush', 'lock', 'Diamond Rush', 'Winning gems lock, the others turn again', 'High', ['#2f7fe8', '#2a1470'], C, ['🟦', '🟩', '🟨', '🟪', '💍', '👑', '💎', '✨', '🔮'], ['Spark', 'Orb'], { refit: true, lineCount: 20 }),
  def('wild-west-gold', 'shots', 'Wild West Gold', 'The sheriff shoots symbols wild', 'Medium', ['#d9822a', '#4a1c0c'], A, ['🌵', '🥾', '🍺', '🔫', '🐎', '🤠', '🪙', '⭐', '💰'], ['Sheriff star', 'Golden sack'], { refit: true, hits: [2, 4] }),
  def('lucky-dragon', 'linked', 'Lucky Dragon', 'Two to six reels show the same', 'High', ['#d9302a', '#3a0f1c'], F, ['🎋', '🏮', '🥠', '🧧', '🐟', '🐯', '🐉', '☯️', '🪙'], ['Yin-Yang', 'Coin'], { refit: true, reels: 6, shape: [3, 3, 3, 3, 3, 3], pays: 'ways' }),
  def('viking-fortune', 'split', 'Viking Fortune', 'The axe splits symbols in two', 'High', ['#3f86c4', '#12284a'], F, ['ᚱ', '📯', '🪓', '🛡️', '⛵', '🐦‍⬛', '🧙', '⚡', '🪙'], ['Lightning', 'Coin of Odin'], { refit: true }),
  def('space-odyssey', 'swap', 'Space Odyssey', 'Seven reels, and two of them beam to another place', 'High', ['#7a3ff0', '#140a3a'], F, ['⭐', '🌙', '☄️', '🪐', '🚀', '👽', '🌌', '🛸', '🌠'], ['Flying saucer', 'Shooting star'], { refit: true, reels: 7, lineCount: 25, shape: Array(7).fill(3) }),
  def('mystic-wolf', 'sticky', 'Mystic Wolf', 'Moon wilds stay for all the free spins', 'High', ['#5a6fd8', '#141a44'], F, ['🐾', '🪶', '🏹', '🗿', '🦅', '🐻', '🐺', '🌕', '🔥'], ['Full moon', 'Tribal fire'], { refit: true }),
  def('candy-blast', 'glass', 'Candy Blast', 'Four reels of sweets fall again and again', 'Low', ['#ff5fa8', '#5a1470'], C, ['🍬', '🍭', '🍩', '🧁', '🍦', '🎂', '🍫', '🌈', '🎁'], ['Rainbow', 'Gift'], { refit: true, reels: 4, shape: [4, 4, 4, 4], ladder: [1, 2, 3, 4], freeLadder: [2, 4, 6, 8] }),
  def('aztec-sun', 'purge', 'Aztec Sun', 'The sun burns the small symbols away', 'High', ['#e8792a', '#4a1408'], A, ['🎭', '🌽', '🐆', '🐍', '🛕', '🗓️', '👺', '☀️', '💎'], ['Sun', 'Gemstone'], { refit: true }),
  def('blazing-sevens', 'nudge', 'Blazing 7s', 'Reels slip down to complete the win', 'Low', ['#e8302a', '#3a0818'], C, ['🍒', '🍋', '🍊', '🍇', '🍉', '🔔', '7️⃣', '⭐', '🔥'], ['Star', 'Flame'], { refit: true }),
  def('fruit-carnival', 'wheels', 'Fruit Carnival', 'Five reels and the carnival wheel', 'Medium', ['#e83f8f', '#2a1a7a'], C, ['🍓', '🍑', '🍍', '🥝', '🍉', '🍒', '🔔', '🍀', '🎡'], ['Clover', 'Wheel of fortune'], { refit: true }),
  def('money-rush', 'cash', 'Money Rush', 'Collect the cash on every reel', 'High', ['#1fa050', '#06301c'], C, ['💵', '💴', '🪙', '💳', '🏦', '🤑', '💰', '🎰', '💎'], ['Jackpot', 'Diamond'], { refit: true }),
  def('merlin-spell', 'mystery', "Merlin's Spell", 'Covered symbols open as one', 'High', ['#8a3ff0', '#1a0a44'], F, ['🧪', '📜', '🕯️', '🔮', '🐉', '🏰', '🧙', '✨', '⭐'], ['Magic', 'Magic star'], { refit: true }),
  def('ocean-pearls', 'spots', 'Ocean Pearls', 'Winning places grow pearls up to x10', 'Medium', ['#1f9fd0', '#06305a'], A, ['🐚', '🦀', '🐠', '🐙', '🐢', '🐬', '🦪', '🌊', '🫧'], ['Wave', 'Bubble'], { refit: true, reels: 6, shape: Array(6).fill(4), lineCount: 30 }),
  def('desert-explorer', 'shots', 'Desert Explorer', 'The storm buries symbols and digs up equal ones', 'High', ['#e0a03a', '#5a2a10'], A, ['🧭', '🗺️', '🏺', '🐫', '🔦', '🤠', '🏜️', '🧭', '📖'], ['Compass', 'Book'], { refit: true, same: true, hits: [4, 7], shot: 420 }),
  def('golden-lady', 'linked', 'Golden Lady', 'The mirror: left and right show the same', 'Medium', ['#d83f7a', '#3a0a2a'], F, ['♠️', '♥️', '♦️', '♣️', '💍', '👒', '👸', '💎', '🌹'], ['Diamond', 'Rose'], { refit: true, mirror: true, link: 200 }),
  def('emerald-clover', 'multiwild', 'Emerald Clover', 'Lucky wilds carry x2 to x5', 'Medium', ['#2fb04a', '#08361c'], F, ['🍀', '🍺', '🎩', '🌈', '🪙', '🧚', '☘️', '🌈', '🏺'], ['Rainbow', 'Pot of gold'], { refit: true }),
  def('royal-gems', 'anywhere', 'Royal Gems', 'Seven reels, three side by side pay anywhere', 'Medium', ['#8a4cf0', '#241058'], C, ['🟥', '🟦', '🟩', '🟨', '💎', '👑', '🏆', '💜', '✨'], ['Amethyst', 'Spark'], { refit: true, reels: 7, shape: Array(7).fill(3), lineCount: 25 }),
  def('jester-jackpot', 'shuffle', 'Jester Jackpot', 'The jester mixes the board when nothing pays', 'High', ['#18a078', '#3a0f5a'], F, ['🎲', '🎯', '🎪', '🎈', '🃏', '🤡', '🎰', '🃏', '🎁'], ['Jester', 'Gift'], { refit: true }),
  def('pirate-treasure', 'stampede', 'Pirate Treasure', 'The cannon rolls one symbol over whole reels', 'High', ['#2f6fd0', '#0f1c4a'], A, ['⚓', '🧭', '🗡️', '🦜', '🏴‍☠️', '🚢', '💰', '💀', '🗺️'], ['Skull', 'Map'], { refit: true, run: 130 }),
  def('arctic-fortune', 'lock', 'Arctic Fortune', 'Four frozen reels: winners freeze, the rest turns', 'Low', ['#4ac0e8', '#0f3f70'], A, ['❄️', '⛄', '🧊', '🐧', '🐻‍❄️', '🦭', '🏔️', '🌟', '🌨️'], ['Polar star', 'Blizzard'], { refit: true, reels: 4, shape: [4, 4, 4, 4], lineCount: 16, pay: FLAT }),
  def('jungle-safari', 'stampede', 'Jungle Safari', 'A stampede fills two or three reels', 'Medium', ['#6fae2a', '#1c3a0c'], A, ['🌴', '🦜', '🐍', '🦒', '🐘', '🦁', '🦏', '🐅', '🥁'], ['Tiger', 'Drum'], { refit: true, shape: Array(5).fill(4), lineCount: 30 }),
  def('samurai-blade', 'split', 'Samurai Blade', 'One cut, two symbols: up to 6 more on a reel', 'High', ['#e0453f', '#2a0c1a'], F, ['🌸', '🎎', '🏯', '🍵', '⛩️', '🥷', '⚔️', '🐉', '🏮'], ['Dragon', 'Lanterns'], { refit: true, shape: Array(5).fill(4), cut: 220 }),
  def('football-fever', 'kicks', 'Football Fever', 'Three balls, five penalty kicks', 'Medium', ['#2fa845', '#0c3a5a'], S, ['👟', '🧤', '🥅', '📣', '🏟️', '⚽', '🏆', '🟨', '🏅'], ['Yellow card', 'Medal'], { refit: true }),
  def('gold-miner', 'cash', 'Gold Miner', 'The miner digs up every nugget', 'Medium', ['#d9952a', '#3f1f0c'], A, ['⛏️', '🪨', '🔦', '🚂', '🧨', '🤠', '🥇', '💣', '💎'], ['Dynamite', 'Diamond'], { refit: true, shape: Array(5).fill(4), lineCount: 30, special: 7 }),
  def('lucky-seven-wheel', 'wheels', 'Lucky Seven Wheel', 'Three reels of sevens and a lucky wheel', 'Low', ['#f0702a', '#4a0f1c'], C, ['🍒', '🍋', '🍇', '🍉', '🔔', '💎', '7️⃣', '⭐', '🎡'], ['Star', 'Wheel'], { refit: true, reels: 3, shape: [3, 3, 3], fixed: THREE, special: 6, pay: THREE_PAY, wheel: [2, 3, 5, 2, 8, 3, 2, 12, 3, 5, 2, 40] }),
  def('night-racer', 'combo', 'Night Racer', 'Every win shifts up a gear', 'High', ['#3f5ff0', '#1a0a44'], S, ['⛽', '🔧', '🚦', '🏁', '🚓', '🏎️', '🏆', '⚡', '🏁'], ['Lightning', 'Flag'], { refit: true }),
  def('emerald-vault', 'spots', 'Emerald Vault', 'Twenty-five safes, winning ones multiply', 'High', ['#18a070', '#08302a'], A, ['🔑', '🪙', '💰', '📿', '👑', '❇️', '🧰', '🔐', '🔮'], ['Vault door', 'Orb'], { refit: true, shape: Array(5).fill(5), lineCount: 40, special: 2, top: 15 }),
  def('royal-fruits', 'multiwild', 'Royal Fruits', 'Four royal reels, wilds up to x10', 'Medium', ['#3f5fe8', '#1a1258'], C, ['🍒', '🍊', '🍇', '🔔', '🍉', '7️⃣', '💎', '⭐', '🪙'], ['Star', 'Coin'], { refit: true, reels: 4, shape: Array(4).fill(3), lineCount: 9, special: 4, times: [[2, 60], [3, 28], [5, 10], [10, 2]] }),
  def('wild-kingdom', 'linked', 'Wild Kingdom', 'Herds run side by side over six reels', 'High', ['#d98f2a', '#3f2408'], A, ['🐾', '🦒', '🐎', '🦅', '🐺', '🐘', '🦁', '🐅', '🥁'], ['Tiger', 'Drum'], { refit: true, reels: 6, shape: Array(6).fill(4), lineCount: 30, links: [[0, 55], [2, 30], [3, 11], [4, 4]] }),
  def('hall-of-legends', 'heroes', 'Hall of Legends', 'Four legends help, each in his own way', 'High', ['#d0502a', '#2f0c2a'], F, ['⚔️', '🛡️', '👷', '🕵️', '🏴‍☠️', '🧔', '🤴', '🐉', '🏮'], ['Dragon', 'Lantern'], { refit: true }),
  def('fruit-tower', 'purge', 'Fruit Tower', 'Five floors, the small fruits leave one by one', 'Low', ['#f0762a', '#4a1408'], C, ['🍒', '🍋', '🍊', '🫐', '🍉', '🔔', '7️⃣', '⭐', '🪙'], ['Star', 'Coin'], { refit: true, reels: 3, shape: [5, 5, 5], lineCount: 15, special: 3.4, pay: THREE_PAY }),
  def('clover-cash', 'cash', 'Clover Cash', 'Four by four, the clover collects the coins', 'Medium', ['#2fb050', '#0a3a1c'], C, ['🍋', '🍊', '🍓', '🔔', '🪙', '7️⃣', '💎', '⭐', '🍀'], ['Star', 'Clover'], { refit: true, reels: 4, shape: Array(4).fill(4), lineCount: 16, special: 7.5 }),
  def('honey-meadow', 'cluster', 'Honey Meadow', 'Groups of flowers fall, the honey multiplier grows', 'Medium', ['#d98a12', '#2b4a14'], A, ['🌼', '🌻', '🪻', '🥄', '🟨', '🍯', '🐝', '💧', '🛖'], ['Honey drop', 'Beehive']),
  def('sushi-drop', 'cluster', 'Sushi Drop', 'Every fall raises the multiplier, in every spin', 'High', ['#d9603f', '#0d2528'], C, ['🍣', '🥒', '🍤', '🟢', '🥣', '🍥', '🍜', '🥢', '🐱'], ['Golden chopsticks', 'Lucky cat'], { baseRise: true, weights: WIDE, pay: STEEP, wild: 1.2 }),
  def('flower-market', 'cluster', 'Flower Market', 'Many small bouquets, often', 'Low', ['#e0567f', '#23401f'], C, ['🌺', '🧡', '💛', '💙', '🌸', '🤍', '🌹', '🚿', '💐'], ['Watering can', 'Bouquet'], { wild: 3, pay: FLAT, weights: [16, 15, 15, 14, 13, 12, 11] }),
  def('marble-olympus', 'ways', 'Marble Olympus', '1024 ways, wilds double in the free spins', 'High', ['#3f7fc4', '#101d3a'], F, ['🏺', '🌿', '🎵', '⛑️', '👡', '🐎', '🧔', '⚡', '🏛️'], ['Lightning', 'Temple'], { wildDouble: true, pay: STEEP }),
  def('roman-arena', 'ways', 'Roman Arena', '1024 ways, free spins pay triple', 'High', ['#a8432a', '#2a0f0a'], A, ['🥇', '🪙', '🏺', '🗡️', '🛡️', '🦁', '🪖', '🦅', '🏇'], ['Eagle standard', 'Chariot'], { freeMult: 3, weights: LOW }),
  def('night-express', 'ways', 'Night Express', '1024 ways, the multiplier picks up speed', 'Medium', ['#14614c', '#04140f'], C, ['🧳', '⌚', '☕', '🎫', '🎩', '🧢', '👒', '🚂', '🔑'], ['Locomotive', 'Golden key'], { freeRise: true }),
  def('maharaja-palace', 'diamond', 'Maharaja Palace', '720 ways, the middle reel turns all wild', 'High', ['#c4581a', '#3a0f2e'], F, ['🪷', '🥭', '📿', '🪕', '🪶', '🐘', '👳', '🦚', '🕌'], ['Peacock', 'Golden dome'], { freeWildReel: 2 }),
  def('thousand-nights', 'diamond', 'Thousand Nights', '720 ways under the stars, rising multiplier', 'Medium', ['#2c3a9a', '#0b0a2a'], F, ['🍎', '🫖', '🏮', '🥿', '🧞‍♂️', '🐅', '🧞', '🪔', '🌙'], ['Magic lamp', 'Crescent moon'], { freeRise: true, pay: FLAT }),
  def('flamenco-fire', 'diamond', 'Flamenco Fire', '720 ways, every prize doubled in the free spins', 'Medium', ['#c41f2a', '#25050a'], C, ['🎶', '🪭', '🍊', '🎩', '🌺', '🎸', '💃', '❤️‍🔥', '🐂'], ['Burning heart', 'Black bull'], { freeMult: 2, wildDouble: true }),
  def('fisherman-bay', 'coins', 'Fisherman Bay', 'Catch six coins and pull the jackpots in', 'Medium', ['#1f7fa0', '#06222e'], S, ['🪱', '🎈', '🎣', '🧰', '🐟', '🐠', '🐡', '🧑‍🌾', '🪙'], ['Fisherman', 'Fish coin']),
  def('cocktail-beach', 'coins', 'Cocktail Beach', 'Coins stay on the bar until the last respin', 'Low', ['#18a59a', '#073038'], C, ['🍋', '🩴', '🕶️', '🏐', '🍸', '🍹', '🥥', '🏄', '🪙'], ['Surfboard', 'Palm coin'], { pay: FLAT, special: 16, respinCoin: 60 }),
  def('bank-robbers', 'coins', 'Bank Robbers', 'Crack the safe: four jackpots', 'High', ['#4a4f63', '#0b0c12'], A, ['🧤', '🔦', '🔧', '📻', '🎭', '🚐', '🦹‍♀️', '🚨', '🪙'], ['Alarm', 'Padlock coin'], { pay: STEEP, special: 14, respinCoin: 80 }),
  def('steam-city', 'shifting', 'Steam City', 'Reels of 2 to 6 rows, up to 46656 ways', 'High', ['#a5622a', '#1b0f08'], F, ['⚙️', '🕰️', '🥽', '🚰', '🦉', '🎈', '👩‍🔧', '🔮', '❤️'], ['Energy core', 'Clockwork heart'], { freeRise: true }),
  def('dino-valley', 'shifting', 'Dino Valley', 'The reels grow and shrink, triple free spins', 'High', ['#3d7a2a', '#0b1c0a'], A, ['🌿', '🥚', '🐚', '🦴', '🦕', '🦅', '🦖', '🟠', '☄️'], ['Amber', 'Meteor'], { freeMult: 3, pay: STEEP }),
  def('storm-chasers', 'shifting', 'Storm Chasers', 'Every spin another shape, wilds pay double', 'Medium', ['#2f5a66', '#080f16'], S, ['☂️', '🧭', '🧥', '🔭', '🚧', '🛻', '👩', '⚡', '🌪️'], ['Lightning ring', 'Tornado'], { wildDouble: true, freeMult: 2 }),
  def('retro-diner', 'wheel', 'Retro Diner', 'One line and the wheel over the counter', 'Medium', ['#d1383f', '#12332d'], C, ['🥤', '🍟', '🍔', '🎤', '🛼', '🚗', '👩‍🍳', '🌟', '📻'], ['Chrome star', 'Jukebox']),
  def('disco-nights', 'wheel', 'Disco Nights', 'One line, the floor lights up, the wheel turns', 'High', ['#c4267f', '#1d0826'], C, ['👠', '📼', '😎', '⛓️', '🪮', '🎷', '🕺', '🪩', '🟪'], ['Disco ball', 'Dance floor'], { pay: STEEP, wheel: [1, 1, 2, 1, 3, 1, 1, 5, 1, 2, 15, 60] }),
  def('vinyl-club', 'wheel', 'Vinyl Club', 'One line of jazz, a calm wheel', 'Low', ['#1f3f7a', '#080d1c'], C, ['💿', '🥁', '🎻', '🎺', '🎹', '🎙️', '👩‍🎤', '📀', '🎼'], ['Golden record', 'Gramophone'], { pay: FLAT, wild: 12, wheel: [2, 1, 2, 3, 1, 2, 4, 2, 1, 6, 3, 10] }),
  def('vampire-manor', 'walking', 'Vampire Manor', 'The blood moon walks and gives respins', 'High', ['#7a0f22', '#0d0308'], F, ['🕯️', '🍷', '🪞', '🦇', '🥀', '👩‍🦰', '🧛', '🌕', '⚰️'], ['Blood moon', 'Coffin'], { freeMult: 2, pay: STEEP }),
  def('ghost-hotel', 'walking', 'Ghost Hotel', 'The green flame goes from room to room', 'Medium', ['#4c4a78', '#0a0c18'], F, ['🗝️', '🛎️', '☎️', '🖼️', '🐈‍⬛', '🤵', '👰', '👻', '🛗'], ['Ghost flame', 'Elevator'], { wild: 2 }),
  def('mad-laboratory', 'walking', 'Mad Laboratory', 'Sparks jump from reel to reel', 'Medium', ['#3f9a1f', '#120a22'], F, ['🧪', '🧤', '🧠', '🔌', '🔬', '🐀', '🧑‍🔬', '🟢', '🧟'], ['Spark', 'Monster'], { freeMult: 3, weights: LOW }),
  def('butterfly-garden', 'both', 'Butterfly Garden', 'Pays from both sides, wilds open over the reel', 'Low', ['#1f9a8a', '#0a2a2e'], F, ['🤍', '💛', '💚', '🧡', '🦋', '💜', '🏵️', '🌟', '🌷'], ['Chrysalis', 'Crystal flower'], { pay: FLAT, wild: 2.8 }),
  def('crystal-swan', 'both', 'Crystal Swan', 'A quiet lake with big waves', 'High', ['#8f9fc4', '#1a1f38'], F, ['📍', '🎼', '🩰', '🎭', '🪶', '🖤', '💃', '🦢', '💎'], ['White swan', 'Chandelier'], { pay: STEEP, freeMult: 2 }),
  def('fox-forest', 'both', 'Fox Forest', 'Autumn prizes from the left and the right', 'Medium', ['#c4641a', '#1f1a0a'], A, ['🌰', '🍁', '🍄', '🫐', '🦔', '🦡', '🦊', '🌲', '🏮'], ['Golden cone', 'Lantern'], { freeRise: true }),
  def('detective-street', 'collect', 'Detective Street', 'Collect footprints, the small clues turn to big ones', 'High', ['#4d5a3a', '#0e110b'], A, ['🔍', '👆', '📓', '🔗', '⌨️', '💡', '🕵️', '✉️', '👣'], ['Sealed letter', 'Footprint'], { pay: STEEP }),
  def('royal-kitchen', 'collect', 'Royal Kitchen', 'Lift the lids and the menu gets better', 'Medium', ['#b5562a', '#26100a'], C, ['🍅', '🧄', '🌶️', '🧀', '🦞', '🍗', '👨‍🍳', '🔪', '🍽️'], ['Golden knife', 'Silver dish'], { need: 3 }),
  def('rock-stage', 'collect', 'Rock Stage', 'Fill the meter, the volume goes up', 'High', ['#c41f1f', '#0c0c0f'], C, ['🔺', '🥢', '⛓️', '🔊', '🥁', '🎸', '👨‍🎤', '💀', '🎤'], ['Skull ring', 'Golden microphone'], { need: 5, maxLevel: 5, pay: MID, special: 2.6 }),
  def('eagle-castle', 'pick', 'Eagle Castle', 'Behind twelve gates lies the treasure', 'High', ['#9a1f22', '#1a1213'], A, ['🌿', '🦯', '☕', '🪕', '🧿', '⚔️', '🐐', '🦅', '🏰'], ['Golden eagle', 'Castle tower'], { prizes: [2, 2, 2, 3, 3, 4, 5, 6, 10, 20, 50, 150] }),
  def('wine-cellar', 'pick', 'Wine Cellar', 'Twelve barrels, three are yours', 'Low', ['#7a1f3f', '#1c0a0c'], C, ['🟤', '🌀', '🍇', '🧀', '🍷', '🛢️', '👨‍🌾', '✨', '🍾'], ['Golden grapes', 'Old bottle'], { pay: FLAT, prizes: [3, 3, 4, 4, 5, 5, 6, 7, 8, 10, 12, 20] }),
  def('deep-submarine', 'pick', 'Deep Submarine', 'Shine the light on twelve chests', 'Medium', ['#14566a', '#03121a'], A, ['⭕', '🎛️', '🧯', '🐟', '🦑', '🤿', '👨‍✈️', '🪼', '🗿'], ['Jellyfish', 'Sunken head']),
  // five games all in gold
  def('golden-bull', 'coins', 'Golden Bull', 'Six golden coins wake the bull: four jackpots', 'High', ['#c98a12', '#2a0a08'], C, ['🧲', '🔔', '🪙', '🧈', '👑', '🦁', '🐂', '🛡️', '🟡'], ['Golden shield', 'Bull coin'], { pay: STEEP, special: 14.5, respinCoin: 75 }),
  def('midas-palace', 'collect', 'Midas Palace', 'Golden crowns turn everything the king touches to gold', 'High', ['#d09a1c', '#24103a'], F, ['🍎', '🌹', '🏆', '🎶', '🦚', '🪑', '🤴', '✋', '👑'], ['Golden hand', 'Golden crown'], { need: 3, maxLevel: 5 }),
  def('gold-forge', 'walking', 'Gold Forge', 'The golden flame walks and heats reel after reel', 'Medium', ['#d9701a', '#1c0a04'], A, ['🔩', '🧲', '🔧', '🔨', '🫕', '🗡️', '👨‍🏭', '🔥', '🧈'], ['Golden flame', 'Gold bar'], { wild: 1.8, freeMult: 2 }),
  def('golden-koi', 'ways', 'Golden Koi', '1024 ways through a golden pond', 'Medium', ['#b8901c', '#06281e'], F, ['🪷', '🪭', '🏮', '🐢', '🐸', '🕊️', '🐠', '⚪', '🔔'], ['Golden pearl', 'Temple bell'], { freeRise: true, wildDouble: true }),
  def('karat-24', 'wheel', '24 Karat', 'One line of jewels and a wheel of diamonds', 'High', ['#c9a02a', '#0c0a0c'], C, ['💍', '🌼', '⛓️', '⌚', '📿', '🐆', '👗', '⭐', '🎡'], ['Diamond star', 'Diamond wheel'], { pay: STEEP, wheel: [1, 2, 1, 1, 4, 1, 2, 1, 12, 1, 3, 40] }),
  // games from the candy world, most of them with bombs
  def('jelly-town', 'blast', 'Jelly Town', 'Bombs and colour balls clear the jelly', 'Medium', ['#e0468f', '#3a1450'], C, ['❤️', '🟠', '⭐', '🟩', '💧', '🌸', '🧸', '💣', '🌈'], ['Jelly bomb', 'Colour ball']),
  def('lollipop-land', 'blast', 'Lollipop Land', 'Sweet chains with a multiplier up to x15', 'High', ['#2f9fd9', '#1c1450'], C, ['🔴', '🍊', '🍋', '🥝', '🔵', '🟣', '🍭', '💣', '🌈'], ['Candy bomb', 'Colour ball'], { pay: STEEP, maxMult: 15, wild: 1.3 }),
  def('chocolate-river', 'diamond', 'Chocolate River', '720 ways, the middle reel turns to chocolate', 'Medium', ['#8a4a22', '#1f0d08'], C, ['⬜', '🌰', '🍓', '🍪', '🍒', '🧁', '🍰', '🪙', '💝'], ['Chocolate coin', 'Box of pralines'], { freeWildReel: 2, pay: FLAT }),
  def('ice-cream-drop', 'blast', 'Ice Cream Drop', 'Scoops fall, chocolate bombs go off', 'High', ['#3fb8a8', '#3a1848'], C, ['🍓', '🍊', '🍋', '🥝', '🟦', '🍨', '🍦', '💣', '🌈'], ['Chocolate bomb', 'Rainbow scoop'], { reels: 7, shape: [7, 7, 7, 7, 7, 7, 7], pay: STEEP, wild: 2 }),
  def('jelly-pop', 'blast', 'Jelly Pop', 'A small board with many bombs', 'Medium', ['#8a3fc4', '#2a0f4a'], C, ['❤️', '🟠', '⭐', '🟩', '💧', '🔷', '🌸', '💣', '🌈'], ['Jelly bomb', 'Rainbow ball'], { reels: 6, shape: [6, 6, 6, 6, 6, 6], wild: 3, special: 0.9 }),
  def('bubble-reef', 'blast', 'Bubble Reef', 'Sea mines and pearls on the reef', 'Medium', ['#1f8fb8', '#06283a'], C, ['🦀', '🧡', '🐡', '🐢', '🐚', '🐋', '🐙', '💣', '🦪'], ['Sea mine', 'Rainbow pearl'], { reels: 8, shape: Array(8).fill(7), wild: 1.4, special: 0.8, maxMult: 12 }),
  def('balloon-party', 'blast', 'Balloon Party', 'Fireworks clear the sky', 'Low', ['#4a4fb8', '#12103a'], C, ['🔴', '🧡', '⭐', '🐕', '👑', '🎁', '🥳', '🚀', '🪩'], ['Firework', 'Rainbow balloon'], { reels: 9, shape: Array(9).fill(7), pay: FLAT, wild: 1.8 }),
  def('cookie-village', 'blast', 'Cookie Village', 'Many small crumbs, often', 'Low', ['#d9822a', '#3a1420'], C, ['❤️', '🎃', '⭐', '🎄', '❄️', '🏠', '🟣', '💣', '🌈'], ['Chocolate bomb', 'Sprinkle ball'], { reels: 7, shape: Array(7).fill(8), pay: FLAT, wild: 2.2, maxMult: 8 }),
  // three games of lucky sevens
  def('fire-ice-7', 'both', 'Fire & Ice 7', 'Fire pays from the left, ice from the right', 'High', ['#2f7fd0', '#3a0a08'], C, ['🍒', '🍋', '🔔', '🛎️', '🟥', '7️⃣', '7️⃣', '⭐', '🔮'], ['Star of fire and ice', 'Crystal ball'], { pay: STEEP, freeMult: 2, weights: LOW }),
  def('chrome-777', 'wheel', 'Chrome 777', 'The old one-line machine with a prize wheel', 'Medium', ['#c4262a', '#1a0c10'], C, ['🍒', '🔔', '🟥', '🟥', '7️⃣', '7️⃣', '7️⃣', '🌟', '🪙'], ['Chrome star', 'Lucky coin'], { wheel: [1, 1, 2, 1, 3, 1, 7, 1, 2, 1, 3, 77] }),
  def('royal-diamond-7', 'coins', 'Royal Diamond 7', 'Six diamonds open the treasure of the crown', 'High', ['#6b2f9a', '#12061f'], C, ['🟣', '🔔', '🍀', '🟨', '7️⃣', '7️⃣', '7️⃣', '👑', '💎'], ['Crown', 'Diamond'], { special: 15, respinCoin: 72 }),
  // 88-102: fifteen games, each with a way to play of its own (./models2.js)
  def('kulshedra', 'heads', 'Kulshedra', 'Cut the seven heads of the dragon', 'High', ['#2f6b4a', '#0a120f'], F, ['🪙', '🔥', '🛡️', '📯', '⚔️', '👁️', '🐉', '🤺', '🐲'], ['Highland warrior', 'Ring of heads'], { pay: STEEP }),
  def('zana-e-maleve', 'flight', 'Zana e Maleve', 'The mountain fairy leaves wilds on her way', 'Medium', ['#3f6bb8', '#0a1230'], F, ['🌼', '🍃', '🦋', '🪈', '🐐', '💧', '🧚', '🪄', '🌕'], ['Star wand', 'Full moon']),
  def('syri-i-kalter', 'bubbles', 'Syri i Kaltër', 'Bubbles bring multipliers up from the deep', 'Medium', ['#1590a8', '#04222e'], A, ['🪨', '🌿', '🐟', '🔹', '💠', '🦪', '🧿', '🌀', '🫧'], ['Blue drop', 'Bubble']),
  def('kalaja-e-arte', 'castle', 'Kalaja e Artë', 'Every floor of the castle raises the prizes', 'High', ['#b8702a', '#26100a'], A, ['🗝️', '🏺', '🏹', '🚩', '⛑️', '🛡️', '🤴', '🚪', '🏰'], ['Golden gate', 'Tower']),
  def('black-hole', 'hole', 'Black Hole', 'The hole swallows everything small', 'High', ['#5a2fb8', '#05030f'], F, ['🌑', '🔴', '🔵', '🛰️', '🟢', '👩‍🚀', '🪐', '🌟', '🕳️'], ['Burning star', 'Black hole'], { pay: STEEP }),
  def('dragon-forge', 'forge', 'Dragon Forge', 'Three equal ones melt into something better', 'High', ['#b8321a', '#140605'], F, ['⚫', '🟤', '⚪', '🟡', '♦️', '🗡️', '🐉', '🔨', '⚒️'], ['Fire hammer', 'Anvil']),
  def('time-machine', 'ages', 'Time Machine', 'Four ages, every one pays more', 'High', ['#a8742a', '#0c1420'], F, ['⚙️', '⏳', '🧭', '⌚', '💡', '🌐', '👩‍🔬', '🔵', '🕰️'], ['Time energy', 'Time machine']),
  def('glass-breaker', 'glass', 'Glass Breaker', 'Winning glass breaks, prizes climb', 'Medium', ['#8a3fa8', '#120818'], C, ['🌹', '☀️', '⭐', '🍃', '🐦', '🦋', '🦁', '🔨', '🏵️'], ['Silver hammer', 'Rosette']),
  def('twin-worlds', 'twin', 'Twin Worlds', 'Day and night turn together', 'Medium', ['#c4902a', '#121a44'], F, ['🌼', '🪻', '🍃', '🪶', '🦌', '🐺', '👸', '🌗', '🌀'], ['Sun and moon coin', 'Gate of two worlds']),
  def('monster-hunt', 'monster', 'Monster Hunt', 'Every win hits the monster', 'High', ['#4a7a2a', '#0a1408'], A, ['💣', '🕸️', '🧪', '🏹', '🪓', '🦷', '🤠', '➹', '🐾'], ['Golden arrow', 'Monster track']),
  def('treasure-map', 'map', 'Treasure Map', 'Sail from island to island', 'Medium', ['#1f93a0', '#2a1a0c'], A, ['🥥', '🔭', '📜', '⚓', '🦜', '🧰', '👩‍✈️', '🧭', '❌'], ['Golden compass', 'Treasure island']),
  def('magnet-mania', 'magnet', 'Magnet Mania', 'The magnet pulls equal ones together', 'Medium', ['#3f5ab8', '#0c0a1c'], F, ['🔩', '⚙️', '🧵', '💡', '🔋', '⚪', '👨‍🔬', '⚡', '🧲'], ['Energy coil', 'Golden magnet']),
  def('sky-kingdom', 'sky', 'Sky Kingdom', 'Every win lets the reels grow', 'High', ['#4a93d0', '#14264a'], F, ['☁️', '🪶', '🔷', '🎈', '🕊️', '🪕', '🧔', '🌈', '⛩️'], ['Sun gem', 'Golden gate']),
  def('sweet-candy-storm', 'storm', 'Sweet Candy Storm', 'Stripes clear rows, colour bombs clear colours', 'Medium', ['#e0468f', '#3a1450'], C, ['❤️', '🟠', '⭐', '🍀', '🔷', '🌸', '🧸', '🌈', '🍭'], ['Rainbow ball', 'Lollipop']),
  def('olympus-empire', 'empire', 'Olympus Empire', 'Eighty symbols and a climb to the throne', 'High', ['#c8962a', '#101a3c'], F, ['🔷', '💚', '🔴', '🌿', '🏆', '🎵', '⛑️', '🧔', '⚡'], ['Thunder king', 'Lightning']),
  // 103-114: candy, gold and fruit. The first two are drawn as a 3D machine (`drum`).
  def('juicy-777-3d', 'ways', 'Juicy 777 3D', 'A shining 3D machine, 27 ways, sevens all around', 'Medium', ['#e0208f', '#2a0a5a'], C, ['🍒', '🍋', '🍊', '🟣', '🍇', '🔔', '7️⃣', '⭐', '🎁'], ['Golden star', 'Gift box'], { drum: true, reels: 3, shape: [3, 3, 3], wild: 5, wildReels: [1, 2], special: 6, freeSpins: { 3: 8, 4: 10, 5: 12 }, freeMult: 2, pay: [[1, 1, 2], [1, 1, 2.4], [1, 1, 3], [1, 1, 4], [1, 1, 7], [1, 1, 14], [1, 1, 40]] }),
  def('candy-reels-3d', 'both', 'Candy Reels 3D', 'Round 3D reels of candy, paid from both sides', 'Medium', ['#ff4fa8', '#3a1470'], C, ['🫘', '🍬', '🟠', '🦯', '💗', '💜', '7️⃣', '🍭', '🍫'], ['Rainbow lollipop', 'Candy box'], { drum: true, freeMult: 2 }),
  def('gummy-bear-party', 'cluster', 'Gummy Bear Party', 'Bears dance in groups, every fall pays more', 'Medium', ['#3fb8e8', '#4a1a7a'], C, ['🟠', '🐟', '⭐', '🍏', '❤️', '🐻', '🧸', '🐻‍❄️', '🫙'], ['Golden bear', 'Bear jar'], { baseRise: true }),
  def('donut-heaven', 'diamond', 'Donut Heaven', '720 ways above the clouds, triple free spins', 'Medium', ['#ff6fae', '#5a1f5a'], C, ['🍪', '🟢', '🌸', '🍫', '🧁', '🍦', '🍩', '🟡', '🎁'], ['Golden donut', 'Bakery box'], { freeMult: 3 }),
  def('candy-gold-rush', 'coins', 'Candy Gold Rush', 'Sweets wrapped in gold and four jackpots', 'High', ['#e83f9a', '#4a0f5a'], C, ['💙', '💚', '💗', '🦯', '🧈', '👑', '🧰', '🌟', '🪙'], ['Golden star', 'Candy coin'], { special: 14.6, respinCoin: 74, pay: STEEP }),
  def('piggy-fortune', 'pick', 'Piggy Fortune', 'Twelve piggy banks, three are yours', 'High', ['#2fa84a', '#123a6a'], C, ['🧲', '🍀', '🔑', '🪙', '🧈', '💰', '🐷', '💎', '🐖'], ['Diamond', 'Piggy bank'], { prizes: [2, 2, 3, 3, 4, 5, 6, 8, 12, 20, 40, 120] }),
  def('rainbow-sevens', 'ways', 'Rainbow Sevens', '1024 ways through all the colours', 'High', ['#8a4cf0', '#14307a'], C, ['🟦', '🟩', '🔔', '7️⃣', '7️⃣', '7️⃣', '7️⃣', '🌈', '🍯'], ['Rainbow seven', 'Pot of gold'], { wildDouble: true, freeRise: true }),
  def('golden-fruits', 'walking', 'Golden Fruits', 'The golden pineapple walks from reel to reel', 'Medium', ['#1fa08a', '#0f3a5a'], C, ['🍒', '🍋', '🍊', '🟣', '🍉', '🍓', '7️⃣', '🍍', '🥣'], ['Golden pineapple', 'Fruit bowl'], { freeMult: 2 }),
  def('juice-splash', 'bubbles', 'Juice Splash', 'Juice bubbles multiply the prizes', 'Medium', ['#ff7a1f', '#7a1450'], C, ['🟢', '🍋', '🍏', '🫐', '🍊', '🍇', '🍓', '🧃', '🫧'], ['Rainbow juice', 'Juice bubble']),
  def('gem-pop', 'blast', 'Gem Pop', 'Golden bombs and rainbow gems, up to x12', 'High', ['#2fb0e0', '#3a1a8a'], F, ['🟠', '🟡', '💚', '💧', '🟣', '💗', '❤️', '💣', '🌈'], ['Golden bomb', 'Rainbow gem'], { maxMult: 12, wild: 1.5, pay: STEEP }),
  def('lucky-gifts', 'collect', 'Lucky Gifts', 'Golden tickets turn small gifts into big ones', 'Medium', ['#e8304f', '#1f4a8a'], C, ['🎈', '🎺', '🎲', '🎂', '🎁', '🎁', '🎁', '⭐', '🎫'], ['Party star', 'Golden ticket'], { need: 3, special: 2.4 }),
  def('sugar-kingdom', 'sky', 'Sugar Kingdom', 'Every win builds the candy castle higher', 'High', ['#f07ac0', '#5a3ab0'], F, ['🍬', '🌹', '🧁', '🍰', '🏰', '🦄', '👸', '🍭', '🚪'], ['Rainbow sceptre', 'Gingerbread gate']),
  // 115-118: slots with a screen of their own (./models2.js)
  def('giant-777', 'giant', 'Giant 777', 'Three giant reels, second chances, a lit stage', 'High', ['#2f6fe8', '#2a0a4a'], C, ['🍒', '🟦', '🟪', '🟥', '🔔', '7️⃣', '7️⃣', '💎', '⭐'], ['Diamond seven', 'Stage star'], { drum: true }),
  def('royal-rings', 'rings', 'Royal Rings', 'Three golden rings turn around one star', 'Medium', ['#18a8b8', '#3a1a6a'], F, ['☁️', '🐚', '🌙', '🍃', '💗', '☀️', '👑', '🌟', '🧭'], ['Golden star', 'Compass']),
  def('fluffy-giants', 'mega', 'Fluffy Giants', 'Three reels become one giant symbol', 'Medium', ['#e85aa8', '#2a2a8a'], C, ['🍋', '🍄', '🌸', '👾', '👹', '👻', '👑', '🌈', '🥚'], ['Rainbow fluff', 'Giant egg']),
  def('jackpot-tower', 'tower', 'Jackpot Tower', 'The golden lift climbs to the jackpot', 'High', ['#c23fb0', '#14164a'], C, ['💳', '🕶️', '⌚', '🏎️', '🛥️', '✈️', '💎', '🛗', '🔼'], ['Golden lift', 'Up button']),
];
export const isModelGame = (g) => !!g?.model;

/** What the browser may know: everything the player is shown, not the chances of single symbols. */
export const publicModelGame = (g) => ({
  id: g.id, name: g.name, tagline: g.tagline, volatility: g.volatility, color: g.color, category: g.category, draft: !!g.draft, symbols: g.symbols, model: g.model, order: MODELS.indexOf(g.model),
  rtp: g.rtp, reels: g.reels, shape: g.shape ?? null, lines: g.lines, paylines: g.paylines, paytable: g.paytable, scatterPay: {}, freeSpins: g.freeSpins ?? {}, freeSpinMultiplier: g.freeMult ?? 1,
  wildExpand: !!g.wildExpand, ...(g.drum ? { drum: true } : {}), ...(g.refit ? { refit: true } : {}), wildName: g.wildName, scatterName: g.scatterName,
  rules: { baseRise: !!g.baseRise, wildDouble: !!g.wildDouble, freeRise: !!g.freeRise, freeWildReel: g.freeWildReel ?? null, need: g.need ?? 0, maxMult: g.maxMult ?? 0, jackpots: g.jackpots ?? null, wheel: g.wheel ?? null, freeLadder: g.freeLadder ?? null, ladder: g.ladder ?? null, bonusSpins: g.bonusSpins ?? 0, prizes: g.prizes ? [...g.prizes].sort((a, b) => a - b) : null, gears: g.gears ?? null, top: g.top ?? 0, chance: g.goal ?? 0 },
});
