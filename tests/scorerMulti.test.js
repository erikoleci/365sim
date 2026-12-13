import { describe, it, expect } from 'vitest';
import { scorerMarketSpec, isScorerMarketName, decideScorerLeg } from '../server/playerScorer.js';
import { describeMarket } from '../server/marketRules.js';

const g = (team, player, detail = '') => ({ team, player, detail });

describe('scorer market names', () => {
  it('recognises the anytime scorer twins and the 2+ / 3+ forms', () => {
    expect(scorerMarketSpec('Shenon Gol Lojtari')).toEqual({ need: 1 });
    expect(scorerMarketSpec('Shenon gol gjate ndeshjes Lojtari')).toEqual({ need: 1 });
    expect(scorerMarketSpec('Shenon 2 ose me shume gola lojtari')).toEqual({ need: 2 });
    expect(scorerMarketSpec('Shenon 3 ose me shume gola lojtari')).toEqual({ need: 3 });
    expect(scorerMarketSpec('Shenon golin e pare Lojtari')).toBeNull();
    expect(isScorerMarketName('Shenon 2 ose me shume gola lojtari')).toBe(true);
    expect(describeMarket('x', 'Shenon 3 ose me shume gola lojtari').autoSettles).toBe(true);
  });
});

describe('decideScorerLeg with need = 2 / 3', () => {
  const opt = { autoWin: true };
  it('WON once he has the goals', () => {
    const goals = [g('A', 'Kevin Diks'), g('B', 'Max Meyer'), g('A', 'Kevin Diks')];
    expect(decideScorerLeg('Kevin Diks', goals, 2, 1, { ...opt, need: 2 })).toBe('WON');
    expect(decideScorerLeg('Kevin Diks', goals, 2, 1, { ...opt, need: 3 })).toBe('LOST');
  });
  it('LOST only when every goal is logged with a name', () => {
    expect(decideScorerLeg('Kevin Diks', [g('A', 'Kevin Diks'), g('B', 'Max Meyer')], 1, 1, { ...opt, need: 2 })).toBe('LOST');
    expect(decideScorerLeg('Kevin Diks', [g('A', 'Kevin Diks'), g('B', '')], 1, 1, { ...opt, need: 2 })).toBeNull(); // unnamed goal
    expect(decideScorerLeg('Kevin Diks', [g('A', 'Kevin Diks')], 1, 1, { ...opt, need: 2 })).toBeNull();            // goal missing from the log
  });
  it('an own goal never auto-wins', () => {
    const goals = [g('A', 'Kevin Diks (a.g.)'), g('A', 'Kevin Diks')];
    expect(decideScorerLeg('Kevin Diks', goals, 2, 0, { ...opt, need: 2 })).toBeNull();
  });
  it('need 1 behaves as before', () => {
    expect(decideScorerLeg('Kevin Diks', [g('A', 'Kevin Diks')], 1, 0, { ...opt })).toBe('WON');
    expect(decideScorerLeg('Kevin Diks', [], 0, 0, { ...opt })).toBe('LOST');
  });
});
