// Every video slot: the classic reels-and-lines games (./games.js) and the games with other ways to play (./modelGames.js).
import { SLOT_GAMES, publicGame } from './games.js';
import { playRound } from './engine.js';
import { MODEL_GAMES, publicModelGame } from './modelGames.js';

export const ALL_SLOTS = [...SLOT_GAMES, ...MODEL_GAMES];
export const getAnySlot = (id) => ALL_SLOTS.find((g) => g.id === id) || null;
export const playAnySlot = (g, rng) => (g.model ? g.play(rng) : playRound(g, rng));
export const publicSlot = (g) => (g.model ? publicModelGame(g) : publicGame(g));
/** Games whose pictures are still missing are for the super admin only. */
export const mayOpenSlot = (g, superAdmin) => !g.draft || superAdmin;
