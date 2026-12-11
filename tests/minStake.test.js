import { describe, it, expect } from 'vitest';
import fs from 'fs';

// The server limits and the bet slip limits must say the same thing (50 lek / 0.5 euro minimum).
const server = fs.readFileSync('server/routes/bets.js', 'utf8');
const slip = fs.readFileSync('components/BetSlip.tsx', 'utf8');

describe('minimum stake', () => {
  it('server: 50 lek and 0.5 euro', () => {
    expect(server).toMatch(/const MIN_STAKE = 50;/);
    expect(server).toMatch(/const MIN_STAKE_EUR = 0\.5;/);
  });
  it('bet slip shows the same limits', () => {
    expect(slip).toMatch(/ALL: \{ min: 50,/);
    expect(slip).toMatch(/EUR: \{ min: 0\.5,/);
  });
});
