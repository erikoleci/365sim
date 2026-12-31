import { describe, it, expect } from 'vitest';
import { displayTeam } from '../server/teamDisplay.js';
import { sameTeam } from '../server/fixtureDedupe.js';

describe('team display names', () => {
  it('writes Brighton for every spelling of the club', () => {
    for (const n of ['Brighton Hove Albion', 'Brighton & Hove Albion', 'brighton and hove albion', 'Brighton']) expect(displayTeam(n)).toBe('Brighton');
  });
  it('leaves every other club alone', () => {
    for (const n of ['Manchester United', 'Brentford', 'Brighton Women', '', null]) expect(displayTeam(n)).toBe(n);
  });
  it('the renamed club is still the same club for the duplicate check', () => { expect(sameTeam('Brighton', 'Brighton Hove Albion')).toBe(true); });
});
