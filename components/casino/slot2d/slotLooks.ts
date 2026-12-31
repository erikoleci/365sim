// What makes a slot look and move like no other: what its board is made of, how its reels stand, how the symbols come, and how the board
// lies on the page. One line per game: stuff, stand, motion, lie. A
// dash (or no line) keeps the look of its way to play (STYLE in ModelSlot.tsx): many games keep it on purpose, only some look special.
export type Stuff = 'wood' | 'stone2' | 'ice' | 'neon' | 'discs' | 'cards' | 'shelf' | 'hex' | 'bubble' | 'capsule' | 'paper' | 'light' | 'rainbow' | 'clear' | 'metal' | 'velvet';
export type Stand = 'flat' | 'wave' | 'stairs' | 'arch' | 'valley' | 'zigzag';
export type Motion = 'roll' | 'up' | 'drop' | 'flip' | 'pop';
export interface Look { stuff?: Stuff; stand?: Stand; motion?: Motion; lie?: 'slant' | 'tilt' | 'left' | 'right'; drum?: boolean; tile?: boolean }
const L = (s: string): Record<string, Look> => Object.fromEntries(s.trim().split('\n').map((l) => { const [id, stuff, stand, motion, lie, more] = l.trim().split(/\s+/); return [id, { ...(stuff === 'drum' ? { drum: true } : stuff !== '-' ? { stuff } : {}), ...(stand !== '-' ? { stand } : {}), ...(motion !== '-' ? { motion } : {}), ...(lie && lie !== '-' ? { lie } : {}), ...(more ? { tile: true } : {}) } as Look]; }));
export const LOOKS = L(`
  pharaoh-gold stone2 arch roll - tile
  diamond-rush clear flat pop - tile
  wild-west-gold wood flat drop - tile
  lucky-dragon velvet wave roll - tile
  viking-fortune shelf flat drop - tile
  space-odyssey neon arch pop - tile
  mystic-wolf paper flat flip - tile
  candy-blast light flat drop - tile
  aztec-sun stone2 stairs roll - tile
  blazing-sevens drum - - - tile
  fruit-carnival rainbow flat roll - tile
  money-rush metal flat up - tile
  merlin-spell paper arch flip - tile
  ocean-pearls bubble wave pop - tile
  desert-explorer stone2 valley drop - tile
  golden-lady velvet flat flip - tile
  emerald-clover discs wave roll - tile
  royal-gems clear valley pop - tile
  jester-jackpot cards zigzag flip - tile
  pirate-treasure wood valley roll tilt tile
  arctic-fortune ice flat drop - tile
  jungle-safari wood zigzag roll - tile
  samurai-blade paper flat up slant tile
  football-fever rainbow flat roll slant tile
  gold-miner wood stairs drop - tile
  lucky-seven-wheel light flat roll - tile
  night-racer neon flat up slant tile
  emerald-vault metal flat flip
  royal-fruits velvet arch roll
  wild-kingdom wood wave roll
  hall-of-legends paper flat flip
  fruit-tower shelf flat drop
  clover-cash discs flat pop
  honey-meadow hex flat drop
  sushi-drop shelf flat drop
  flower-market discs flat pop
  marble-olympus - - up
  roman-arena - - roll
  night-express - - up
  maharaja-palace - - roll
  thousand-nights paper - pop
  flamenco-fire cards - flip
  fisherman-bay bubble flat up
  cocktail-beach wood flat drop tilt
  bank-robbers - - flip
  steam-city - - up
  dino-valley - - drop
  storm-chasers - - roll
  disco-nights rainbow - pop
  vinyl-club - - up
  karat-24 - - flip
  vampire-manor - - up
  ghost-hotel - - flip
  mad-laboratory - - up
  butterfly-garden - - pop
  crystal-swan ice arch roll
  fox-forest wood arch drop
  detective-street paper flat flip tilt
  royal-kitchen shelf flat drop
  rock-stage - - roll
  eagle-castle - - drop
  wine-cellar - - roll
  deep-submarine - - up
  golden-bull - - drop
  midas-palace light arch roll
  gold-forge - - drop
  golden-koi - - roll
  jelly-town light flat drop
  lollipop-land - - pop
  chocolate-river cards - drop
  ice-cream-drop ice flat drop
  jelly-pop bubble flat pop
  bubble-reef bubble flat up
  balloon-party - - up
  cookie-village cards flat drop
  fire-ice-7 ice valley roll
  royal-diamond-7 - - flip
  kulshedra - - drop
  zana-e-maleve - - drop
  syri-i-kalter bubble valley up
  kalaja-e-arte - - up
  black-hole - - pop
  dragon-forge - - drop
  time-machine - - flip
  glass-breaker rainbow flat drop
  twin-worlds - flat flip
  monster-hunt wood stairs roll
  treasure-map paper wave roll tilt
  magnet-mania - - pop
  sky-kingdom - - up
  sweet-candy-storm hex flat pop
  olympus-empire - - drop
  gummy-bear-party bubble flat drop
  donut-heaven light - pop
  candy-gold-rush cards flat drop
  piggy-fortune discs flat flip
  rainbow-sevens rainbow wave roll
  golden-fruits light flat roll
  juice-splash bubble zigzag up
  gem-pop hex flat drop
  lucky-gifts cards zigzag pop
  sugar-kingdom ice - drop
  jackpot-tower - - roll
`);
