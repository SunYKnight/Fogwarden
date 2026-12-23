import type { AttackRoll, Creature, CreatureAction, CreatureSize, Grid, Settings, Vec2 } from '@/core/model';
import { formatModifier } from '@/core/rules/abilities';
import { gridDistanceFt } from '@/core/rules/distance';
import { footprintCells } from '@/core/rules/space';
import type { AttackResult } from '@/state/encounterActions';

export type AttackOutcome = 'critical' | 'hit' | 'miss' | 'fumble';

/** An attack rolled against the target the DM picked, its damage waiting to be applied. */
export interface ResolvedAttack {
  attackerId: string;
  targetId: string;
  /** Plain sentence, as logged, e.g. "Goblin 1 hits Thorin with Scimitar (18 vs AC 18): 3 slashing". */
  sentence: string;
  /** Dice behind the sentence, plus the reach or range warning. */
  detail: string;
  outcome: AttackOutcome;
  /** Damage of a hit, critical dice included; 0 on a miss. */
  damage: number;
  /** Rolled by a creature whose turn it is not, e.g. a reaction. */
  outOfTurn: boolean;
  /** Reach or range problem, e.g. "50 ft away, beyond the 5 ft reach". */
  warning: string | null;
}

/** A natural 20 always hits, a natural 1 always misses; otherwise the total has to reach the armor class. */
export function attackOutcome(result: AttackResult, armorClass: number): AttackOutcome {
  const natural = result.toHit.terms[0]?.kept[0];
  let outcome: AttackOutcome = result.toHit.total >= armorClass ? 'hit' : 'miss';
  if (natural === 20) {
    outcome = 'critical';
  } else if (natural === 1) {
    outcome = 'fumble';
  }
  return outcome;
}

export function isHit(outcome: AttackOutcome): boolean {
  return outcome === 'hit' || outcome === 'critical';
}

export function damageTotal(result: AttackResult): number {
  return result.damage.reduce((sum, d) => sum + d.total, 0);
}

export interface AttackSentence {
  attacker: string;
  target: string;
  armorClass: number;
  action: string;
  result: AttackResult;
  outOfTurn: boolean;
}

/**
 * The roll as a sentence a table reads aloud: "Goblin 1 hits Thorin with Scimitar (18 vs AC 18): 3 slashing",
 * "Goblin 1 misses Elara with Shortbow (9 vs AC 16)"; natural 20 and 1 say so instead of the totals.
 */
export function attackSentence({ attacker, target, armorClass, action, result, outOfTurn }: AttackSentence): string {
  const outcome = attackOutcome(result, armorClass);
  const versus = `${result.toHit.total} vs AC ${armorClass}`;
  const why: Record<AttackOutcome, string> = { critical: 'natural 20', hit: versus, miss: versus, fumble: 'natural 1' };
  const verb = isHit(outcome) ? (outcome === 'critical' ? 'critically hits' : 'hits') : 'misses';
  const damage = result.damage.map((d) => `${d.total} ${d.type}`).join(' + ');
  const dealt = isHit(outcome) && damage !== '' ? `: ${damage}` : '';
  return `${attacker} ${verb} ${target} with ${action} (${why[outcome]})${dealt}${outOfTurn ? ' · out of turn' : ''}`;
}

export interface Placed {
  position: Vec2;
  size: CreatureSize;
}

/** Grid distance between the nearest squares of the two creatures' spaces; adjacent creatures are 5 ft apart. */
export function creatureDistanceFt(a: Placed, b: Placed, grid: Grid, rule: Settings['diagonalRule']): number {
  const centre = (cell: { col: number; row: number }) => ({
    x: (cell.col + 0.5) * grid.feetPerSquare,
    y: (cell.row + 0.5) * grid.feetPerSquare,
  });
  const from = footprintCells(a.position, a.size, grid).map(centre);
  const to = footprintCells(b.position, b.size, grid).map(centre);
  return Math.min(...from.flatMap((p) => to.map((q) => gridDistanceFt(p, q, grid, rule))));
}

function rangedWarning(range: { normal: number; long: number }, distanceFt: number): string | null {
  let warning: string | null = null;
  if (distanceFt > range.long) {
    warning = `${distanceFt} ft away, beyond the ${range.long} ft long range`;
  } else if (distanceFt > range.normal) {
    warning = `${distanceFt} ft away, beyond ${range.normal} ft: disadvantage`;
  }
  return warning;
}

/**
 * What 5e says against an attack over `distanceFt`: out of reach for melee (5 ft unless stated), beyond long
 * range or at disadvantage beyond normal range for ranged ones; thrown weapons may do either. Null when fine.
 */
export function rangeWarning(attack: AttackRoll, distanceFt: number): string | null {
  const reach = attack.reachFt ?? 5;
  const meleeWarning = distanceFt > reach ? `${distanceFt} ft away, beyond the ${reach} ft reach` : null;
  let warning: string | null = null;
  if (attack.kind === 'melee-weapon' || attack.kind === 'melee-spell') {
    warning = meleeWarning;
  } else if (attack.kind === 'melee-or-ranged') {
    warning = meleeWarning && (attack.rangeFt ? rangedWarning(attack.rangeFt, distanceFt) : meleeWarning);
  } else if (attack.rangeFt) {
    warning = rangedWarning(attack.rangeFt, distanceFt);
  }
  return warning;
}

/** Actions and bonus actions with an attack roll, the ones a button can roll in one click. */
export function attackActions(creature: Creature | null): CreatureAction[] {
  return [...(creature?.actions ?? []), ...(creature?.bonusActions ?? [])].filter((a) => a.attack);
}

export function attackLabel(action: CreatureAction): string {
  const damage = action.attack?.damage.map((d) => d.formula).join(' + ') ?? '';
  return `${action.name} ${formatModifier(action.attack?.toHit ?? 0)}${damage ? ` · ${damage}` : ''}`;
}
