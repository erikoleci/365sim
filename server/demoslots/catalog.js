import { createRequire } from 'module';
import pool from '../db.js';
import { CASINO_MODES } from '../casinoAccess.js';

// Free demo slots of real studios, through Exactplay's public launcher (https://gameserver.exactplay.com/terms).
// They have their own play money: nothing here reads or writes a 365sim balance, bet or statistic.
// games.json is a fixed list: only games that were opened in a real browser, on desktop and phone size, from the studio's own server.
const DATA = createRequire(import.meta.url)('./games.json');
export const LAUNCHER = 'https://gameserver.exactplay.com';
const IMAGES = 'https://s3.exactplay.com';

export const demoGames = DATA.games.map(([provider, slug, name, image]) => ({ id: `${provider}/${slug}`, provider, name, image: `${IMAGES}/${image}`, url: `${LAUNCHER}/game/${provider}/${slug}` }));
export const demoProviders = DATA.providers.map(({ code, name }) => ({ code, name, games: demoGames.filter((g) => g.provider === code).length }));
// The launcher moves the frame on to the studio's server, so the page policy has to name both. A host that is not listed stays blocked.
export const DEMO_FRAME_SOURCES = [LAUNCHER, ...new Set(DATA.providers.flatMap((p) => p.hosts.map((h) => `https://${h}`)))];

// Who sees them, on top of the casino switch: off | super (default) | all. Unreadable -> super, never open by accident.
const KEY = 'casino_demo_access';
export async function getDemoAccess() {
  try {
    const { rows } = await pool.query('SELECT value FROM kv_store WHERE key = $1', [KEY]);
    return CASINO_MODES.includes(rows[0]?.value) ? rows[0].value : 'super';
  } catch { return 'super'; }
}
export async function setDemoAccess(mode) {
  if (!CASINO_MODES.includes(mode)) throw new Error('invalid mode');
  await pool.query('INSERT INTO kv_store (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [KEY, mode]);
  return mode;
}
