import type { Condition } from '@/core/model';
import type { PlayerSheet } from '@/sync/protocol';

/** A condition as the player's own chips name it: exhaustion with its level, e.g. "exhaustion 2". */
export function conditionLabel(sheet: Pick<PlayerSheet, 'exhaustion'>, condition: Condition): string {
  return condition === 'exhaustion' && sheet.exhaustion !== undefined ? `exhaustion ${sheet.exhaustion}` : condition;
}
