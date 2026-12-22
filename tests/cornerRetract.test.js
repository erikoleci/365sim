import { describe, it, expect } from 'vitest';
import { retractDecision } from '../server/london365GameDetails.js';

const T0 = 1_000_000;
describe('corner events the provider took back', () => {
  it('waits for the lower counter to hold before removing anything', () => {
    const seen = new Map();
    expect(retractDecision({ home: 1, away: 9 }, { home: 1, away: 8 }, seen, 'm', T0, 90000)).toEqual([]);
    expect(retractDecision({ home: 1, away: 9 }, { home: 1, away: 8 }, seen, 'm', T0 + 60000, 90000)).toEqual([]);
    expect(retractDecision({ home: 1, away: 9 }, { home: 1, away: 8 }, seen, 'm', T0 + 91000, 90000)).toEqual([{ team: 'away', keep: 8, was: 9 }]);
  });
  it('a one-message glitch changes nothing (counter back up resets the wait)', () => {
    const seen = new Map();
    retractDecision({ away: 9 }, { away: 8 }, seen, 'm', T0, 90000);
    expect(retractDecision({ away: 9 }, { away: 9 }, seen, 'm', T0 + 30000, 90000)).toEqual([]);
    expect(retractDecision({ away: 9 }, { away: 8 }, seen, 'm', T0 + 100000, 90000)).toEqual([]);
  });
  it('a different lower value restarts the wait', () => {
    const seen = new Map();
    retractDecision({ away: 9 }, { away: 8 }, seen, 'm', T0, 90000);
    expect(retractDecision({ away: 9 }, { away: 7 }, seen, 'm', T0 + 95000, 90000)).toEqual([]);
  });
  it('never goes to zero without allowZero, never acts when the log is not above the counter', () => {
    const seen = new Map();
    expect(retractDecision({ away: 3 }, { away: 0 }, seen, 'm', T0, 90000)).toEqual([]);
    expect(retractDecision({ away: 3 }, { away: 0 }, seen, 'm', T0 + 999999, 90000)).toEqual([]);
    expect(retractDecision({ away: 3 }, { away: 3 }, seen, 'm', T0 + 999999, 90000)).toEqual([]);
    expect(retractDecision({ away: 2 }, { away: 5 }, seen, 'm', T0 + 999999, 90000)).toEqual([]);
  });
  it('sides and matches are independent', () => {
    const seen = new Map();
    retractDecision({ home: 4, away: 5 }, { home: 3, away: 5 }, seen, 'a', T0, 90000);
    retractDecision({ home: 4, away: 5 }, { home: 4, away: 4 }, seen, 'b', T0, 90000);
    expect(retractDecision({ home: 4, away: 5 }, { home: 3, away: 5 }, seen, 'a', T0 + 91000, 90000)).toEqual([{ team: 'home', keep: 3, was: 4 }]);
    expect(retractDecision({ home: 4, away: 5 }, { home: 4, away: 4 }, seen, 'b', T0 + 91000, 90000)).toEqual([{ team: 'away', keep: 4, was: 5 }]);
  });
});

describe('card events the provider took back', () => {
  it('a red raised and taken back to 0 is removed after the hold, but not before', () => {
    const seen = new Map();
    expect(retractDecision({ away: 1 }, { away: 0 }, seen, 'm#RED_CARD', T0, 90000, true)).toEqual([]);
    expect(retractDecision({ away: 1 }, { away: 0 }, seen, 'm#RED_CARD', T0 + 60000, 90000, true)).toEqual([]);
    expect(retractDecision({ away: 1 }, { away: 0 }, seen, 'm#RED_CARD', T0 + 91000, 90000, true)).toEqual([{ team: 'away', keep: 0, was: 1 }]);
  });
  it('a card that stays in the counter is never touched', () => {
    const seen = new Map();
    expect(retractDecision({ away: 1 }, { away: 1 }, seen, 'm#RED_CARD', T0 + 999999, 90000, true)).toEqual([]);
  });
});

describe('to zero only for a single phantom row', () => {
  it('one logged row above a counter of 0 is removed after the hold (Mumbay - RCF 22.12: log 1, counter 0)', () => {
    const seen = new Map();
    expect(retractDecision({ home: 1 }, { home: 0 }, seen, 'm', T0, 90000, true)).toEqual([]);
    expect(retractDecision({ home: 1 }, { home: 0 }, seen, 'm', T0 + 91000, 90000, true)).toEqual([{ team: 'home', keep: 0, was: 1 }]);
  });
  it('a longer log is never wiped by a counter that shows 0', () => {
    const seen = new Map();
    retractDecision({ home: 4 }, { home: 0 }, seen, 'm', T0, 90000, true);
    expect(retractDecision({ home: 4 }, { home: 0 }, seen, 'm', T0 + 999999, 90000, true)).toEqual([]);
  });
});
