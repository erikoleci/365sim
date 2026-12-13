import { describe, it, expect } from 'vitest';
import { secondYellowReds, cardsCounted } from '../server/cardCount.js';

const ev = (type, team, player = '', detail = '1') => ({ type, team, player, detail });

describe('secondYellowReds', () => {
  it('Inter - Torino: Comuzzo yellow 62\' then red 84\' is a second yellow', () => {
    const r = secondYellowReds([ev('YELLOW_CARD', 'away', 'Pietro Comuzzo'), ev('YELLOW_CARD', 'away', 'Ignazio Abate', '2'), ev('RED_CARD', 'away', 'Pietro Comuzzo'), ev('YELLOW_CARD', 'home', 'Spence D.')]);
    expect(r).toEqual({ home: 0, away: 1 });
  });
  it('a red of a player with no earlier yellow is a straight red', () => {
    expect(secondYellowReds([ev('YELLOW_CARD', 'away', 'Ignazio Abate'), ev('RED_CARD', 'away', 'Pietro Comuzzo')])).toEqual({ home: 0, away: 0 });
  });
  it('names in another form still match (surname)', () => {
    expect(secondYellowReds([ev('YELLOW_CARD', 'home', 'Comuzzo P.'), ev('RED_CARD', 'home', 'Pietro Comuzzo')])).toEqual({ home: 1, away: 0 });
  });
  it('same surname on the other team is another player', () => {
    expect(secondYellowReds([ev('YELLOW_CARD', 'home', 'Silva'), ev('RED_CARD', 'away', 'Silva')])).toEqual({ home: 0, away: 0 });
  });
  it('no names: a red stays straight (never invented), unless the detail says second yellow', () => {
    expect(secondYellowReds([ev('YELLOW_CARD', 'away'), ev('RED_CARD', 'away')])).toEqual({ home: 0, away: 0 });
    expect(secondYellowReds([ev('RED_CARD', 'away', '', 'Second yellow card')])).toEqual({ home: 0, away: 1 });
  });
  it('one yellow pairs with one red only', () => {
    expect(secondYellowReds([ev('YELLOW_CARD', 'home', 'Rossi'), ev('RED_CARD', 'home', 'Rossi'), ev('RED_CARD', 'home', 'Rossi')])).toEqual({ home: 1, away: 0 });
  });
});

describe('cardsCounted', () => {
  it('yellow + red + one more per second-yellow red', () => {
    expect(cardsCounted(2, 1, 3, 1)).toBe(4);
    expect(cardsCounted(2, 1, 3, 0)).toBe(3);
    expect(cardsCounted(2, 1, 3, undefined)).toBe(3);
  });
  it('without the colour split: the plain total', () => {
    expect(cardsCounted(NaN, 1, 3, 1)).toBe(3);
  });
});
