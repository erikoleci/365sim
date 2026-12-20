import { describe, it, expect } from 'vitest';
import { secondYellowReds, cardsCounted } from '../server/cardCount.js';

const ev = (type, team, player = '', detail = '1') => ({ type, team, player, detail });

describe('secondYellowReds', () => {
  it('Inter - Torino: Comuzzo yellow 62\' then red 84\' is a second yellow', () => {
    const r = secondYellowReds([ev('YELLOW_CARD', 'away', 'Pietro Comuzzo'), ev('YELLOW_CARD', 'away', 'Ignazio Abate', '2'), ev('RED_CARD', 'away', 'Pietro Comuzzo'), ev('YELLOW_CARD', 'home', 'Spence D.')]);
    expect(r).toMatchObject({ home: 0, away: 1, possibleHome: 0, possibleAway: 1 });
  });
  it('a red of a player with no earlier yellow is a straight red', () => {
    expect(secondYellowReds([ev('YELLOW_CARD', 'away', 'Ignazio Abate'), ev('RED_CARD', 'away', 'Pietro Comuzzo')])).toMatchObject({ home: 0, away: 0, possibleAway: 0 });
  });
  it('names in another form still match (surname)', () => {
    expect(secondYellowReds([ev('YELLOW_CARD', 'home', 'Comuzzo P.'), ev('RED_CARD', 'home', 'Pietro Comuzzo')])).toMatchObject({ home: 1, away: 0 });
  });
  it('same surname on the other team is another player', () => {
    expect(secondYellowReds([ev('YELLOW_CARD', 'home', 'Silva'), ev('RED_CARD', 'away', 'Silva')])).toMatchObject({ home: 0, away: 0, possibleHome: 0, possibleAway: 0 });
  });
  it('no names: a red stays straight (never invented), unless the detail says second yellow', () => {
    expect(secondYellowReds([ev('YELLOW_CARD', 'away'), ev('RED_CARD', 'away')])).toMatchObject({ home: 0, away: 0, possibleAway: 1 }); // could be a second yellow: unsure
    expect(secondYellowReds([ev('RED_CARD', 'away', '', 'Second yellow card')])).toMatchObject({ home: 0, away: 1 });
    expect(secondYellowReds([ev('RED_CARD', 'away', 'Pietro Comuzzo (2nd yellow)')])).toMatchObject({ home: 0, away: 1 }); // the Flashscore mark
    expect(secondYellowReds([ev('RED_CARD', 'away')])).toMatchObject({ away: 0, possibleAway: 0 }); // no yellow before it: a straight red for sure
  });
  it('one yellow pairs with one red only', () => {
    expect(secondYellowReds([ev('YELLOW_CARD', 'home', 'Rossi'), ev('RED_CARD', 'home', 'Rossi'), ev('RED_CARD', 'home', 'Rossi')])).toMatchObject({ home: 1, away: 0 });
  });
});

describe('cardsCounted', () => {
  it('yellow = 1, a red of ANY kind = 2 (owner 20.12): second-yellow information no longer matters', () => {
    expect(cardsCounted(2, 1, 3, 1)).toBe(4);
    expect(cardsCounted(2, 1, 3, 0)).toBe(4);
    expect(cardsCounted(2, 1, 3, undefined)).toBe(4);
    expect(cardsCounted(0, 1, 1, 0)).toBe(2); // a lone straight red
    expect(cardsCounted(3, 0, 3, 0)).toBe(3);
  });
  it('without the colour split: the plain total', () => {
    expect(cardsCounted(NaN, 1, 3, 1)).toBe(3);
  });
});
