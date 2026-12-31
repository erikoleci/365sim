import type { VideoSlotInfo } from '../../../services/api';
import { artUrl } from '../artUrl';
import { LIVE_TILES, SLOTS_ONLY, TILES, type Tile } from './catalog';

// One list for the lobby: the slots the server sends (/casino/slot-games) and the other games of catalog.ts. Nothing is invented here:
// a game that the server does not send, or that is closed for this account, is not shown.
export type Theme = 'adventure' | 'myth' | 'scifi' | 'luxury' | 'music' | 'mystery' | 'nature' | 'food' | 'table' | 'instant' | 'live' | 'race';
export type CatId = 'all' | 'originals' | 'popular' | 'new' | Theme | 'providers' | 'favorites';
export const CATS: { id: CatId; label: string }[] = [
  { id: 'all', label: 'All Games' }, { id: 'originals', label: '365SIM Originals' }, { id: 'popular', label: 'Popular Slots' }, { id: 'new', label: 'New Releases' },
  { id: 'adventure', label: 'Adventure & Fantasy' }, { id: 'myth', label: 'Mythology' }, { id: 'scifi', label: 'Sci-Fi & Future' }, { id: 'luxury', label: 'Luxury & Classic' },
  { id: 'music', label: 'Music & Entertainment' }, { id: 'mystery', label: 'Mystery & Horror' }, { id: 'nature', label: 'Nature & Animals' }, { id: 'food', label: 'Food & Drinks' },
  { id: 'live', label: 'Live Casino' }, { id: 'table', label: 'Table Games' }, { id: 'instant', label: 'Instant Games' }, { id: 'race', label: 'Racing & Sport' }, { id: 'providers', label: 'Provider Games' },
];

const LISTS: Partial<Record<Theme, string>> = {
  adventure: 'fluffy-giants sugar-kingdom kalaja-e-arte treasure-map monster-hunt dragon-forge kulshedra wild-west-gold viking-fortune merlin-spell emerald-clover samurai-blade desert-explorer pirate-treasure arctic-fortune jungle-safari gold-miner emerald-vault roman-arena bank-robbers dino-valley eagle-castle thousand-nights gold-forge steam-city storm-chasers maharaja-palace crystal-swan lucky-dragon jester-jackpot aztec-sun',
  myth: 'royal-rings kulshedra zana-e-maleve olympus-empire twin-worlds sky-kingdom pharaoh-gold viking-fortune hall-of-legends marble-olympus midas-palace lucky-dragon golden-lady aztec-sun golden-koi thousand-nights mystic-wolf',
  scifi: 'black-hole time-machine magnet-mania space-odyssey steam-city mad-laboratory neon-fruits storm-chasers deep-submarine crash livecrash',
  luxury: 'giant-777 jackpot-tower royal-rings juicy-777-3d rainbow-sevens golden-fruits piggy-fortune candy-gold-rush gem-pop lucky-gifts glass-breaker hot-fruits diamond-rush blazing-sevens fire-fruits-40 mega-hot-100 fruit-carnival money-rush royal-gems lucky-seven-wheel boost-sevens royal-fruits fruit-tower clover-cash karat-24 golden-bull chrome-777 royal-diamond-7 fire-ice-7 night-express wine-cellar midas-palace golden-lady slots holdwin roulette baccarat',
  music: 'lucky-gifts gummy-bear-party rock-stage disco-nights vinyl-club flamenco-fire retro-diner jester-jackpot balloon-party football-fever night-racer',
  mystery: 'monster-hunt vampire-manor ghost-hotel detective-street mad-laboratory mystic-wolf night-express bank-robbers merlin-spell',
  nature: 'syri-i-kalter zana-e-maleve ocean-pearls jungle-safari mystic-wolf wild-kingdom honey-meadow flower-market fisherman-bay butterfly-garden crystal-swan fox-forest eagle-castle dino-valley golden-koi bubble-reef arctic-fortune horses dogs',
  food: 'candy-reels-3d gummy-bear-party donut-heaven candy-gold-rush golden-fruits juice-splash sugar-kingdom juicy-777-3d sweet-candy-storm sushi-drop cocktail-beach royal-kitchen wine-cellar retro-diner candy-blast jelly-town lollipop-land chocolate-river ice-cream-drop jelly-pop cookie-village hot-fruits royal-fruits neon-fruits fire-fruits-40 fruit-carnival fruit-tower tumble',
};
const BY_ID = new Map<string, Theme[]>();
for (const [t, ids] of Object.entries(LISTS)) for (const id of ids.split(' ')) BY_ID.set(id, [...(BY_ID.get(id) || []), t as Theme]);
// A slot added later without a line above still lands somewhere sensible, by the category the server gives it.
const FALLBACK: Record<string, Theme> = { Fantasy: 'adventure', Adventure: 'adventure', Sport: 'music', Classic: 'luxury' };

const EARLIER_NEW = ['clover-cash', 'fruit-tower', 'hall-of-legends', 'wild-kingdom', 'emerald-vault', 'neon-fruits', 'royal-fruits', 'boost-sevens'];
export interface Entry {
  /** Favourites and history use this key; slots keep their plain id, as before. */
  id: string; name: string; sub: string; themes: Theme[]; accent: string; img?: string; wide?: boolean; tile?: Tile; slot?: VideoSlotInfo;
  isNew: boolean; popular: boolean; draft: boolean; live: boolean; playing: number;
}
export const PROVIDER = '365SIM';

export function buildEntries(slots: VideoSlotInfo[], playing: Record<string, number>, popular: string[], isOpen: (key: string) => boolean): Entry[] {
  const hot = new Set(popular);
  const tiles = [...TILES, ...LIVE_TILES].filter((t) => isOpen(t.key) && (!SLOTS_ONLY || t.cat === 'slots' || t.always)).map((t): Entry => ({
    id: `game:${t.key}`, name: t.name, sub: t.tagline, themes: [...(t.cat === 'slots' ? [] : [t.cat]), ...(BY_ID.get(t.key) || [])], accent: t.accent,
    img: t.img && artUrl(`/casino/sm/${t.img}.webp`), wide: t.wide, tile: t, isNew: false, popular: hot.has(t.key), draft: false, live: t.cat === 'live', playing: 0,
  }));
  if (!isOpen('slots')) return tiles;
  return [...slots.map((g): Entry => ({
    id: g.id, name: g.name, sub: g.tagline, themes: BY_ID.get(g.id) || [FALLBACK[g.category || 'Classic'] || 'luxury'], accent: g.color[0],
    img: artUrl(`/slots/sm/${g.id}.webp`), slot: g, isNew: (!!g.model && !g.refit) || EARLIER_NEW.includes(g.id), popular: hot.has(g.id), draft: !!g.draft, live: false, playing: playing[g.id] || 0,
  })), ...tiles];
}

/** The newest first: the last game of the catalogue came last. */
export const newest = (all: Entry[]) => { const l = all.filter((e) => e.isNew && !e.draft); return [...l.filter((e) => e.slot?.model).reverse(), ...l.filter((e) => !e.slot?.model).reverse()]; };
/** What players really played this week first; the rest by how many sit at the game now. */
export const mostPlayed = (all: Entry[], popular: string[]) => { const at = (e: Entry) => { const i = popular.indexOf(e.tile?.key ?? e.id); return i < 0 ? 999 : i; }; return [...all].sort((a, b) => at(a) - at(b) || b.playing - a.playing); };
/** Games that share themes with what the player opened or starred, without the ones he already knows. */
export function recommend(all: Entry[], known: string[]): Entry[] {
  const w = new Map<Theme, number>(); const seen = new Set(known);
  known.forEach((id, i) => all.find((e) => e.id === id)?.themes.forEach((t) => w.set(t, (w.get(t) || 0) + 1 / (1 + i * 0.3))));
  const score = (e: Entry) => e.themes.reduce((s, t) => s + (w.get(t) || 0), 0) / Math.sqrt(e.themes.length || 1);
  return w.size ? all.filter((e) => !seen.has(e.id) && !e.draft && score(e) > 0).sort((a, b) => score(b) - score(a)) : [];
}
export function filterEntries(all: Entry[], cat: CatId, q: string, popular: string[], favs: string[]): Entry[] {
  const s = q.trim().toLowerCase();
  const base = cat === 'all' || cat === 'originals' ? all : cat === 'new' ? newest(all) : cat === 'popular' ? mostPlayed(all.filter((e) => e.slot), popular).slice(0, 30)
    : cat === 'favorites' ? all.filter((e) => favs.includes(e.id)) : cat === 'providers' ? [] : all.filter((e) => e.themes.includes(cat));
  return s ? base.filter((e) => e.name.toLowerCase().includes(s) || e.sub.toLowerCase().includes(s)) : base;
}

const load = (k: string): string[] => { try { const v = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; } };
const save = (k: string, v: string[]) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
export const favourites = () => load('slotFavs');
export const saveFavourites = (v: string[]) => save('slotFavs', v);
export const recents = () => load('casinoRecent');
export const addRecent = (id: string) => { const v = [id, ...recents().filter((x) => x !== id)].slice(0, 16); save('casinoRecent', v); return v; };
