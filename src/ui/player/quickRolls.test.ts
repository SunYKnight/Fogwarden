import { describe, expect, it } from 'vitest';
import { createCreature, SKILLS } from '@/core/model';
import { sheetFromCreature } from '@/core/rules/characterSheet';
import type { PlayerSheet } from '@/sync/protocol';
import { quickRolls, typedRoll } from './quickRolls';

function sheet(extra: Partial<PlayerSheet> = {}): PlayerSheet {
  return {
    id: 'thorin',
    name: 'Thorin',
    hp: { current: 28, max: 28, temp: 0 },
    armorClass: 18,
    speeds: { walk: 25 },
    conditions: [],
    concentrating: false,
    deathSaves: null,
    slots: [],
    ...extra,
  };
}

const saves = { str: 5, dex: 1, con: 4, int: 0, wis: 0, cha: -1 };
const skills = Object.fromEntries(SKILLS.map((s) => [s, s === 'athletics' ? 5 : 0])) as NonNullable<
  PlayerSheet['checks']
>['skills'];

describe('quickRolls', () => {
  it('rolls attacks with their damage, reach and range', () => {
    const rolls = quickRolls(
      sheet({
        attacks: [
          {
            name: 'Handaxe',
            toHit: 5,
            reachFt: 5,
            rangeFt: { normal: 20, long: 60 },
            damage: [
              { formula: '1d6 + 3', type: 'slashing' },
              { formula: '1d4', type: 'fire' },
            ],
            bonusAction: false,
          },
          { name: 'Odd', toHit: -1, reachFt: 5, rangeFt: null, damage: [], bonusAction: true },
        ],
      }),
      null,
    );
    expect(rolls.attacks[0]).toMatchObject({
      hit: { text: 'Handaxe +5', label: 'Handaxe attack', dice: '1d20+5', d20: true },
      damage: { text: '1d6+3+1d4', label: 'Handaxe damage', dice: '1d6+3+1d4', d20: false },
      detail: 'slashing, fire · 5 ft or 20/60 ft',
    });
    expect(rolls.attacks[1]).toMatchObject({ hit: { dice: '1d20-1' }, damage: null, bonusAction: true });
  });

  it("takes saves and skills from the shared sheet, else from the stat block's bonuses", () => {
    const fromBlock = quickRolls(sheet({ checks: { saves, skills } }), null);
    expect(fromBlock.saves[0]).toMatchObject({ text: 'Str +5', label: 'Str save', dice: '1d20+5' });
    expect(fromBlock.skills.find((s) => s.label === 'Athletics')?.dice).toBe('1d20+5');
    expect(fromBlock.skills.find((s) => s.label === 'Sleight Of Hand')?.dice).toBe('1d20+0');

    const full = sheetFromCreature({ ...createCreature('Thorin'), savingThrows: { str: 7 } });
    const spellcasting = [{ source: 'Cleric', ability: 'Wisdom', saveDc: 13, attackBonus: 5 }];
    const fromSheet = quickRolls(sheet({ checks: { saves, skills } }), {
      sheet: { ...full, spellcasting },
      spells: {},
    });
    expect(fromSheet.saves[0]?.dice).toBe('1d20+7');
    expect(fromSheet.attacks).toEqual([
      expect.objectContaining({ hit: expect.objectContaining({ label: 'Spell attack (Cleric)', dice: '1d20+5' }) }),
    ]);
  });

  it('offers no saves or skills without any bonuses', () => {
    expect(quickRolls(sheet(), null)).toEqual({ attacks: [], saves: [], skills: [] });
  });
});

describe('typedRoll', () => {
  it('reads a trailing adv or dis word as the roll mode', () => {
    expect(typedRoll(' 1d20+5 ')).toEqual({ dice: '1d20+5', mode: null });
    expect(typedRoll('1d20+5 adv')).toEqual({ dice: '1d20+5', mode: 'advantage' });
    expect(typedRoll('1d20 - 1 Disadvantage')).toEqual({ dice: '1d20 - 1', mode: 'disadvantage' });
    expect(typedRoll('2d6 fire')).toEqual({ dice: '2d6 fire', mode: null });
  });
});
