import { describe, expect, it } from 'vitest';
import {
  assignScore,
  pointsSpent,
  rollScores,
  scoreMethod,
  scoresFor,
  scoresFromList,
  stepPoint,
  swapScores,
  type Scores,
} from './abilities';

function scores(list: number[]): Scores {
  return scoresFromList(list);
}

describe('builder ability scores', () => {
  it('recognises the method the scores fit', () => {
    expect(scoreMethod(scores([8, 10, 12, 13, 14, 15]))).toBe('array');
    expect(scoreMethod(scores([13, 13, 13, 12, 12, 12]))).toBe('points');
    // 15 × 3 costs 27 already.
    expect(scoreMethod(scores([15, 15, 15, 9, 8, 8]))).toBe('manual');
    expect(scoreMethod(scores([18, 10, 10, 10, 10, 10]))).toBe('manual');
  });

  it('counts point buy costs and stops at the limits', () => {
    expect(pointsSpent(scores([15, 14, 13, 12, 10, 8]))).toBe(27);
    expect(pointsSpent(scores([8, 8, 8, 8, 8, 8]))).toBe(0);
    expect(pointsSpent(scores([16, 8, 8, 8, 8, 8]))).toBeNull();
    const low = scores([8, 8, 8, 8, 8, 8]);
    expect(stepPoint(low, 'strength', 1).strength).toBe(9);
    expect(stepPoint(low, 'strength', -1)).toBe(low);
    const spent = scores([15, 14, 13, 12, 10, 8]);
    // No points left for charisma; 15 is the top.
    expect(stepPoint(spent, 'charisma', 1)).toBe(spent);
    expect(stepPoint(spent, 'strength', 1)).toBe(spent);
    expect(stepPoint(spent, 'strength', -1).strength).toBe(14);
  });

  it('brings scores into a method when it is chosen', () => {
    const rolled = scores([17, 16, 9, 8, 7, 6]);
    expect(scoresFor(rolled, 'manual')).toBe(rolled);
    expect(scoresFor(rolled, 'array')).toEqual(scores([15, 14, 13, 12, 10, 8]));
    // 15, 15, 9, 8, 8, 8 costs 19.
    expect(scoresFor(rolled, 'points')).toEqual(scores([15, 15, 9, 8, 8, 8]));
    expect(scoresFor(scores([18, 18, 18, 18, 8, 8]), 'points')).toEqual(scores([8, 8, 8, 8, 8, 8]));
    const shuffled = scores([8, 15, 14, 10, 13, 12]);
    expect(scoresFor(shuffled, 'array')).toBe(shuffled);
    expect(scoresFor(shuffled, 'points')).toBe(shuffled);
  });

  it('assigns array values by swapping and swaps two abilities', () => {
    const start = scores([15, 14, 13, 12, 10, 8]);
    expect(assignScore(start, 'charisma', 15)).toEqual(scores([8, 14, 13, 12, 10, 15]));
    expect(assignScore(start, 'strength', 15)).toEqual(start);
    expect(swapScores(start, 'dexterity', 'wisdom')).toEqual(scores([15, 10, 13, 12, 14, 8]));
  });

  it('rolls six scores of 4d6 without the lowest die, highest first', () => {
    const dice = [6, 6, 6, 1, 1, 1, 1, 1, 3, 4, 5, 6, 2, 2, 2, 2, 6, 5, 4, 3, 1, 2, 3, 4];
    let at = 0;
    expect(rollScores(() => dice[at++ % dice.length]!)).toEqual([18, 15, 15, 9, 6, 3]);
    expect(scoresFromList([18, 15, 15, 9, 6, 3])).toMatchObject({ strength: 18, charisma: 3 });
  });
});
