// The 46 games of ./models.js. `t` is the factor that brings a game's natural return to about 95% (measured by
// `node scripts/tuneModels.mjs`); like in every slot the super admin's profile decides what is really paid.
// A game that is not in READY is a draft (its pictures are not finished): only the super admin sees and can open it.
import { PAY, smoothLines, PAYLINES, playModelRound, TIERS, MODELS } from './models.js';
import { TUNE } from './modelTune.js';

const READY = new Set(`honey-meadow sushi-drop flower-market marble-olympus roman-arena night-express maharaja-palace flamenco-fire fisherman-bay cocktail-beach
  bank-robbers steam-city dino-valley storm-chasers retro-diner disco-nights vinyl-club vampire-manor ghost-hotel butterfly-garden crystal-swan fox-forest
  detective-street royal-kitchen eagle-castle wine-cellar deep-submarine golden-bull midas-palace gold-forge golden-koi karat-24 jelly-town lollipop-land cookie-village ice-cream-drop jelly-pop bubble-reef balloon-party
  fire-ice-7 chrome-777 royal-diamond-7 rock-stage chocolate-river thousand-nights mad-laboratory`.split(/\s+/));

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
const def = (id, model, name, tagline, volatility, color, category, icons, names, more = {}) => {
  const o = { ...BASE[model], ...more }; const { rtp, t } = TUNE[id] ?? { rtp: 95, t: 1 };
  const counts = o.pays === 'cluster' ? TIERS : Array.from({ length: o.reels - 2 }, (_, i) => i + 3);
  const paylines = o.pays !== 'lines' ? [] : o.lineCount === 1 ? [Array(o.reels).fill(0)] : o.reels === 5 && o.shape[0] === 3 && o.lineCount === 10 ? PAYLINES : smoothLines(o.reels, o.lineCount, o.shape[0]);
  const times = (v) => Number((v * t).toFixed(5));
  const g = {
    ...o, id, model, name, tagline, volatility, color, category, draft: !READY.has(id), rtp,
    symbols: Object.fromEntries([...PAY, 'WILD', 'SCATTER'].map((k, i) => [k, icons[i]])), wildName: names[0], scatterName: names[1],
    paytable: spread(o.pay, counts, t), paylines, lines: paylines.length || 1,
    ...(o.coins ? { coins: o.coins.map(([v, w]) => [typeof v === 'number' ? times(v) : v, w]), jackpots: Object.fromEntries(Object.entries(o.jackpots).map(([k, v]) => [k, times(v)])) } : {}),
    ...(o.wheel ? { wheel: o.wheel.map(times) } : {}), ...(o.prizes ? { prizes: o.prizes.map(times) } : {}),
  };
  g.play = (rng) => playModelRound(g, rng);
  return g;
};
const A = 'Adventure'; const C = 'Classic'; const F = 'Fantasy'; const S = 'Sport';

export const MODEL_GAMES = [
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
];
export const isModelGame = (g) => !!g?.model;

/** What the browser may know: everything the player is shown, not the chances of single symbols. */
export const publicModelGame = (g) => ({
  id: g.id, name: g.name, tagline: g.tagline, volatility: g.volatility, color: g.color, category: g.category, draft: !!g.draft, symbols: g.symbols, model: g.model, order: MODELS.indexOf(g.model),
  rtp: g.rtp, reels: g.reels, shape: g.shape ?? null, lines: g.lines, paylines: g.paylines, paytable: g.paytable, scatterPay: {}, freeSpins: g.freeSpins ?? {}, freeSpinMultiplier: g.freeMult ?? 1,
  wildExpand: !!g.wildExpand, wildName: g.wildName, scatterName: g.scatterName,
  rules: { baseRise: !!g.baseRise, wildDouble: !!g.wildDouble, freeRise: !!g.freeRise, freeWildReel: g.freeWildReel ?? null, need: g.need ?? 0, maxMult: g.maxMult ?? 0, jackpots: g.jackpots ?? null, wheel: g.wheel ?? null, prizes: g.prizes ? [...g.prizes].sort((a, b) => a - b) : null },
});
