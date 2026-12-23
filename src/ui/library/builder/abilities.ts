import { AURORA_ABILITIES, type AuroraAbility, type AuroraBuildInput } from '@/core/import/auroraBuilder';

/**
 * Base ability scores of the builder by the three usual methods: the standard array, point buy and scores
 * typed in or rolled. The build only holds the six scores; the method is what the scores fit.
 */

export type Scores = AuroraBuildInput['scores'];
export type ScoreMethod = 'array' | 'points' | 'manual';

export const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8];
export const POINT_BUDGET = 27;
export const POINT_MIN = 8;
export const POINT_MAX = 15;
const POINT_COST: Record<number, number> = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 };
export const SCORE_MIN = 1;
export const SCORE_MAX = 30;

function values(scores: Scores): number[] {
  return AURORA_ABILITIES.map((a) => scores[a]);
}

function fromValues(list: number[]): Scores {
  return Object.fromEntries(AURORA_ABILITIES.map((a, i) => [a, list[i] ?? POINT_MIN])) as Scores;
}

/** Points the scores cost in point buy; null when one is outside 8 to 15. */
export function pointsSpent(scores: Scores): number | null {
  const costs = values(scores).map((v) => POINT_COST[v]);
  return costs.includes(undefined) ? null : costs.reduce<number>((sum, c) => sum + (c ?? 0), 0);
}

function isStandardArray(scores: Scores): boolean {
  const sorted = values(scores).sort((a, b) => b - a);
  return sorted.every((v, i) => v === STANDARD_ARRAY[i]);
}

/** The method the scores fit: the standard array in any order, else a point buy within budget, else manual. */
export function scoreMethod(scores: Scores): ScoreMethod {
  const spent = pointsSpent(scores);
  return isStandardArray(scores) ? 'array' : spent !== null && spent <= POINT_BUDGET ? 'points' : 'manual';
}

/**
 * Scores to start `method` with: kept where they fit it already, else the standard array in order or, for
 * point buy, the scores brought into 8 to 15 (all 8 when that still costs too much).
 */
export function scoresFor(scores: Scores, method: ScoreMethod): Scores {
  const clamped = fromValues(values(scores).map((v) => Math.max(POINT_MIN, Math.min(POINT_MAX, v))));
  let result = scores;
  if (method === 'array' && !isStandardArray(scores)) {
    result = fromValues(STANDARD_ARRAY);
  } else if (method === 'points' && (pointsSpent(scores) ?? Infinity) > POINT_BUDGET) {
    result = (pointsSpent(clamped) ?? Infinity) > POINT_BUDGET ? fromValues([]) : clamped;
  }
  return result;
}

/** The scores with `value` at `ability`; the ability that held `value` takes the old score (array, rolled). */
export function assignScore(scores: Scores, ability: AuroraAbility, value: number): Scores {
  const other = AURORA_ABILITIES.find((a) => a !== ability && scores[a] === value);
  return { ...scores, [ability]: value, ...(other ? { [other]: scores[ability] } : {}) };
}

export function swapScores(scores: Scores, a: AuroraAbility, b: AuroraAbility): Scores {
  return { ...scores, [a]: scores[b], [b]: scores[a] };
}

/** The scores with `ability` one point up or down in point buy; unchanged outside 8 to 15 or the budget. */
export function stepPoint(scores: Scores, ability: AuroraAbility, delta: 1 | -1): Scores {
  const next = { ...scores, [ability]: scores[ability] + delta };
  const spent = pointsSpent(next);
  return spent !== null && spent <= POINT_BUDGET ? next : scores;
}

/** Six scores of 4d6 without the lowest die each, highest first; `rollD6` gives 1 to 6. */
export function rollScores(rollD6: () => number): number[] {
  return Array.from({ length: AURORA_ABILITIES.length }, () => {
    const dice = Array.from({ length: 4 }, rollD6).sort((a, b) => b - a);
    return dice[0]! + dice[1]! + dice[2]!;
  }).sort((a, b) => b - a);
}

/** The rolled or typed list as scores, strength first. */
export function scoresFromList(list: number[]): Scores {
  return fromValues(list.map((v) => Math.max(SCORE_MIN, Math.min(SCORE_MAX, Math.round(v)))));
}
