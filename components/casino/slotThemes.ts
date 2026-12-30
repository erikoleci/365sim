// The colours of every slot: which game wears which theme, and the theme's button and frame colours (screen: slot2d/Slot2D.tsx).
export type SlotTheme = 'classic' | 'egypt' | 'gems' | 'western' | 'asia' | 'nordic' | 'space' | 'candy' | 'aztec' | 'ocean' | 'magic' | 'sport';
const MAP: Record<string, SlotTheme> = {
  'hot-fruits': 'classic', 'blazing-sevens': 'classic', 'fire-fruits-40': 'classic', 'mega-hot-100': 'classic', 'lucky-seven-wheel': 'classic', 'fruit-carnival': 'classic',
  'pharaoh-gold': 'egypt', 'desert-explorer': 'egypt',
  'diamond-rush': 'gems', 'royal-gems': 'gems', 'golden-lady': 'gems', 'jester-jackpot': 'gems',
  'wild-west-gold': 'western', 'gold-miner': 'western',
  'lucky-dragon': 'asia', 'samurai-blade': 'asia',
  'viking-fortune': 'nordic', 'mystic-wolf': 'nordic', 'arctic-fortune': 'nordic',
  'space-odyssey': 'space', 'night-racer': 'space',
  'candy-blast': 'candy',
  'aztec-sun': 'aztec', 'jungle-safari': 'aztec',
  'ocean-pearls': 'ocean', 'pirate-treasure': 'ocean',
  'merlin-spell': 'magic', 'emerald-clover': 'magic', 'money-rush': 'magic',
  'football-fever': 'sport',
  'boost-sevens': 'classic', 'royal-fruits': 'nordic', 'neon-fruits': 'space', 'emerald-vault': 'aztec', 'wild-kingdom': 'western', 'hall-of-legends': 'asia', 'fruit-tower': 'western', 'clover-cash': 'sport', 'super-slots': 'magic',
};
export const slotTheme = (id: string): SlotTheme => MAP[id] || 'classic';
// Spin button colour + the two shades of the cabinet frame, per theme.
export const THEME_LOOK: Record<SlotTheme, { button: string; body: [string, string]; reel?: [string, string] }> = {
  classic: { button: '#d3202b', body: ['#7a1018', '#4a0a10'], reel: ['#16349c', '#3f7ef2'] }, egypt: { button: '#1f5fc4', body: ['#4a3410', '#231704'] }, gems: { button: '#6a3bd6', body: ['#2a1a5c', '#130a33'] },
  western: { button: '#b8551b', body: ['#4d260c', '#241004'] }, asia: { button: '#c4231d', body: ['#5a120c', '#2a0705'] }, nordic: { button: '#2a7fb8', body: ['#173a57', '#0a1b2b'] },
  space: { button: '#7a2bd6', body: ['#24124f', '#0b0626'] }, candy: { button: '#e0468f', body: ['#6b1f4c', '#340d27'] }, aztec: { button: '#12876a', body: ['#13463a', '#07211b'] },
  ocean: { button: '#0f8f9c', body: ['#0c4350', '#052028'] }, magic: { button: '#6b34b8', body: ['#33184f', '#170a27'] }, sport: { button: '#2b9a3b', body: ['#144a20', '#08240e'] },
};
// Pictures that already say WILD / SCATTER; the others get a caption on the reels.
const says = (list: string) => new Set(list.split(' '));
const WILD_TEXT = says('arctic-fortune aztec-sun candy-blast desert-explorer diamond-rush emerald-clover fire-fruits-40 gold-miner golden-lady jester-jackpot jungle-safari lucky-dragon lucky-seven-wheel merlin-spell money-rush mystic-wolf ocean-pearls pirate-treasure royal-gems samurai-blade viking-fortune emerald-vault');
const SCATTER_TEXT = says('arctic-fortune diamond-rush emerald-clover gold-miner golden-lady jester-jackpot jungle-safari lucky-dragon mystic-wolf night-racer ocean-pearls samurai-blade emerald-vault');
export const captionsOf = (id: string): Record<string, string> => ({ ...(WILD_TEXT.has(id) ? {} : { WILD: 'WILD' }), ...(SCATTER_TEXT.has(id) ? {} : { SCATTER: 'FREE SPINS' }) });
// Aztec Sun's tiles are wide pictures inside a square file: only the middle is used.
export const zoomOf = (id: string): number | undefined => (id === 'aztec-sun' ? 0.52 : undefined);
// Games whose symbols are cut out pictures: they stand free on dark reels instead of on tiles.
const FREE = says('fire-fruits-40 boost-sevens royal-fruits neon-fruits fruit-tower clover-cash emerald-vault wild-kingdom hall-of-legends');
export const isFree = (id: string) => FREE.has(id);
// Games with a landscape backdrop made for a full page: shown sharp. The older backdrops are narrow pictures and stay soft.
const WIDE_BG = says('boost-sevens royal-fruits neon-fruits fruit-tower clover-cash emerald-vault wild-kingdom hall-of-legends');
export const hasWideBg = (id: string) => WIDE_BG.has(id);
