import { describe, expect, it } from 'vitest';
import type { AttackRoll, Grid } from '@/core/model';
import { rollDice } from '@/core/rules/dice';
import type { AttackResult } from '@/state/encounterActions';
import { attackOutcome, attackSentence, creatureDistanceFt, rangeWarning } from './attacks';

/** An attack with +5 to hit whose d20 shows `natural` and that deals `damage` slashing (1d6 showing it). */
function attack(natural: number, damage = 3): AttackResult {
  const toHit = rollDice('1d20+5', { rng: () => (natural - 0.5) / 20 });
  const roll = rollDice('1d6', { rng: () => (damage - 0.5) / 6 });
  return { toHit, critical: natural === 20, damage: [{ type: 'slashing', total: damage, roll, crit: null }], text: '' };
}

const grid = { feetPerSquare: 5 } as Grid;

function weapon(kind: AttackRoll['kind'], reachFt: number | null, rangeFt: AttackRoll['rangeFt']): AttackRoll {
  return { kind, toHit: 4, reachFt, rangeFt, targets: 'one target', damage: [] };
}

describe('attackOutcome', () => {
  it('hits when the total reaches the armor class', () => {
    expect(attackOutcome(attack(10), 15)).toBe('hit');
    expect(attackOutcome(attack(9), 15)).toBe('miss');
  });

  it('hits on a natural 20 and misses on a natural 1 whatever the armor class', () => {
    expect(attackOutcome(attack(20), 30)).toBe('critical');
    expect(attackOutcome(attack(1), 2)).toBe('fumble');
  });
});

describe('attackSentence', () => {
  const base = { attacker: 'Goblin 1', target: 'Thorin', action: 'Scimitar', outOfTurn: false };

  it('reads as a sentence with the totals and the damage of a hit', () => {
    expect(attackSentence({ ...base, armorClass: 18, result: attack(13) })).toBe(
      'Goblin 1 hits Thorin with Scimitar (18 vs AC 18): 3 slashing',
    );
    expect(attackSentence({ ...base, armorClass: 16, result: attack(4) })).toBe(
      'Goblin 1 misses Thorin with Scimitar (9 vs AC 16)',
    );
  });

  it('names natural 20 and 1 and marks attacks out of turn', () => {
    expect(attackSentence({ ...base, armorClass: 30, result: attack(20, 5), outOfTurn: true })).toBe(
      'Goblin 1 critically hits Thorin with Scimitar (natural 20): 5 slashing · out of turn',
    );
    expect(attackSentence({ ...base, armorClass: 2, result: attack(1) })).toBe(
      'Goblin 1 misses Thorin with Scimitar (natural 1)',
    );
  });
});

describe('creatureDistanceFt', () => {
  it('measures between the nearest squares of both spaces', () => {
    const medium = (x: number, y: number) => ({ position: { x, y }, size: 'medium' as const });
    expect(creatureDistanceFt(medium(2.5, 2.5), medium(7.5, 7.5), grid, '5-5-5')).toBe(5);
    expect(creatureDistanceFt(medium(2.5, 2.5), medium(52.5, 2.5), grid, '5-5-5')).toBe(50);
    // A large creature centred on a corner fills the four squares around it.
    const large = { position: { x: 20, y: 0 }, size: 'large' as const };
    expect(creatureDistanceFt(medium(2.5, 2.5), large, grid, '5-5-5')).toBe(15);
  });
});

describe('rangeWarning', () => {
  it('warns about melee attacks beyond reach', () => {
    expect(rangeWarning(weapon('melee-weapon', 5, null), 5)).toBeNull();
    expect(rangeWarning(weapon('melee-weapon', 5, null), 50)).toBe('50 ft away, beyond the 5 ft reach');
    expect(rangeWarning(weapon('melee-weapon', 10, null), 10)).toBeNull();
  });

  it('warns about disadvantage beyond normal range and attacks beyond long range', () => {
    const bow = weapon('ranged-weapon', null, { normal: 80, long: 320 });
    expect(rangeWarning(bow, 80)).toBeNull();
    expect(rangeWarning(bow, 100)).toBe('100 ft away, beyond 80 ft: disadvantage');
    expect(rangeWarning(bow, 400)).toBe('400 ft away, beyond the 320 ft long range');
  });

  it('lets thrown weapons reach in melee or throw at range', () => {
    const dagger = weapon('melee-or-ranged', 5, { normal: 20, long: 60 });
    expect(rangeWarning(dagger, 5)).toBeNull();
    expect(rangeWarning(dagger, 15)).toBeNull();
    expect(rangeWarning(dagger, 30)).toBe('30 ft away, beyond 20 ft: disadvantage');
  });
});
