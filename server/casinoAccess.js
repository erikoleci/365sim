import pool from './db.js';
import { isSuperAdmin } from './roles.js';

// Who may open the casino: 'super' (only the super admin, to review it), 'all' (every player) or 'off' (nobody).
// Kept in kv_store like the other switches; unreadable -> 'super', so a database hiccup never opens the casino to players.
const KEY = 'casino_access';
export const CASINO_MODES = ['off', 'super', 'all'];

export async function getCasinoAccess() {
  try {
    const { rows } = await pool.query('SELECT value FROM kv_store WHERE key = $1', [KEY]);
    return CASINO_MODES.includes(rows[0]?.value) ? rows[0].value : 'super';
  } catch {
    return 'super';
  }
}

export async function setCasinoAccess(mode) {
  if (!CASINO_MODES.includes(mode)) throw new Error('invalid mode');
  await pool.query('INSERT INTO kv_store (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [KEY, mode]);
  return mode;
}

export const canOpenCasino = (mode, role) => mode === 'all' || (mode === 'super' && isSuperAdmin(role));

// The section "our own games" can be closed on its own (the other sections - AG, demo - have their own switches).
// Closed means: players get 403 on the own games; the super admin can still open them. Unreadable -> open, so the casino never changes by accident.
const OWN_KEY = 'casino_own_open';
export async function getOwnGamesOpen() {
  try {
    const { rows } = await pool.query('SELECT value FROM kv_store WHERE key = $1', [OWN_KEY]);
    return rows[0]?.value !== '0';
  } catch {
    return true;
  }
}
export async function setOwnGamesOpen(open) {
  await pool.query('INSERT INTO kv_store (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [OWN_KEY, open ? '1' : '0']);
  return !!open;
}

// Per-game switches: the super admin can close single games (e.g. 'plinko') to players, whatever the casino mode is.
// The super admin can still open a closed game, to test it.
export const CASINO_GAME_KEYS = ['slots', 'roulette', 'baccarat', 'blackjack', 'videopoker', 'dice', 'plinko', 'mines', 'dragontiger', 'wheel', 'keno', 'scratch', 'tumble', 'crash', 'hilo', 'holdwin', 'penalty', 'tower', 'horses', 'cups', 'liveroulette', 'livehorses', 'dogs', 'livedogs', 'livecrash', 'livekeno', 'greyhounds'];
const GAMES_KEY = 'casino_games_disabled';

export async function getDisabledGames() {
  try {
    const { rows } = await pool.query('SELECT value FROM kv_store WHERE key = $1', [GAMES_KEY]);
    const list = JSON.parse(rows[0]?.value || '[]');
    return Array.isArray(list) ? list.filter((g) => CASINO_GAME_KEYS.includes(g)) : [];
  } catch {
    return [];
  }
}

export async function setDisabledGames(list) {
  const clean = [...new Set((Array.isArray(list) ? list : []).filter((g) => CASINO_GAME_KEYS.includes(g)))];
  await pool.query('INSERT INTO kv_store (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [GAMES_KEY, JSON.stringify(clean)]);
  return clean;
}

// Route prefix -> game key
export const gameKeyForPath = (path) => {
  const seg = String(path).split('/')[1] || '';
  if (seg === 'slot-games' || seg === 'slots') return 'slots';
  if (seg === 'dragon-tiger') return 'dragontiger';
  if (seg === 'live-roulette') return 'liveroulette';
  if (seg === 'live-horses') return 'livehorses';
  if (seg === 'live-dogs') return 'livedogs';
  if (seg === 'live-crash') return 'livecrash';
  if (seg === 'live-keno') return 'livekeno';
  return CASINO_GAME_KEYS.includes(seg) ? seg : null;
};
