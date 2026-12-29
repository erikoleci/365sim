import pool from '../../db.js';
import { CASINO_MODES } from '../../casinoAccess.js';

// Who may see HZURA GAME, on top of the casino switch: off | super (default) | all. Unreadable -> super, never open by accident.
const KEY = 'casino_hzura_access';
export async function getHzuraAccess() {
  try {
    const { rows } = await pool.query('SELECT value FROM kv_store WHERE key = $1', [KEY]);
    return CASINO_MODES.includes(rows[0]?.value) ? rows[0].value : 'super';
  } catch { return 'super'; }
}
export async function setHzuraAccess(mode) {
  if (!CASINO_MODES.includes(mode)) throw new Error('invalid mode');
  await pool.query('INSERT INTO kv_store (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [KEY, mode]);
  return mode;
}
