import { describe, it, expect } from 'vitest';
import { surplusGoalIds } from '../server/goalReconcile.js';

const g = (id, team) => ({ id, team });
describe('goal rows above the final score', () => {
  it('removes the latest row of the side with a goal too many (Hussein Dey 0-1, rows 0-1 and 1-1)', () => {
    expect(surplusGoalIds([g(1, 'El Biar'), g(2, 'Hussein')], 'Hussein', 'El Biar', 0, 1)).toEqual([2]);
  });
  it('keeps everything when the rows match or are fewer than the score (missing goals are never invented)', () => {
    expect(surplusGoalIds([g(1, 'A'), g(2, 'B')], 'A', 'B', 1, 1)).toEqual([]);
    expect(surplusGoalIds([g(1, 'A')], 'A', 'B', 2, 1)).toEqual([]);
  });
  it('ignores rows of an unknown team label', () => {
    expect(surplusGoalIds([g(1, 'Other'), g(2, 'A'), g(3, 'A')], 'A', 'B', 1, 0)).toEqual([3]);
  });
});
