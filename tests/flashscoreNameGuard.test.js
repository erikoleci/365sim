import { describe, it, expect } from 'vitest';
import { repeatsYellowName } from '../server/flashscore.js';

const y = (id, team, player) => ({ id, team, type: 'YELLOW_CARD', player });
describe('Flashscore name guard', () => {
  it('refuses a second plain yellow for the same surname on the same side', () => {
    const rows = [y(1, 'away', 'Osorio D.'), y(2, 'away', null), y(3, 'home', 'Ahoka J.')];
    expect(repeatsYellowName(rows, rows[1], 'Dario Osorio')).toBe(true);
  });
  it('allows the same surname on the other side, other surnames, and reds', () => {
    const rows = [y(1, 'away', 'Osorio D.'), y(2, 'home', null)];
    expect(repeatsYellowName(rows, rows[1], 'Dario Osorio')).toBe(false);
    expect(repeatsYellowName(rows, { id: 5, team: 'away', type: 'YELLOW_CARD', player: null }, 'Kamada D.')).toBe(false);
    expect(repeatsYellowName(rows, { id: 6, team: 'away', type: 'RED_CARD', player: null }, 'Osorio D.')).toBe(false);
  });
});
