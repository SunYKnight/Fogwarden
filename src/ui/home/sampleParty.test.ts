import { describe, expect, it } from 'vitest';
import { characterSheetSchema, creatureSchema } from '@/core/model';
import { creatureResources } from '@/core/rules/resources';
import { SAMPLE_CHARACTERS, SAMPLE_PARTY } from './sampleParty';

describe('sample party', () => {
  it('holds three valid level 3 player characters with sheets', () => {
    const characters = Object.values(SAMPLE_CHARACTERS);
    expect(characters).toHaveLength(3);
    for (const { creature, sheet } of characters) {
      expect(creatureSchema.parse(creature)).toMatchObject({ kind: 'player', level: 3 });
      expect(characterSheetSchema.parse(sheet).proficiencyBonus).toBe(2);
      expect(creature.actions.some((a) => a.attack !== null)).toBe(true);
    }
  });

  it('derives bonuses from scores and proficiencies', () => {
    const { creature, sheet } = SAMPLE_CHARACTERS.thorin;
    expect(sheet.savingThrows.str).toEqual({ proficient: true, bonus: 5 });
    expect(sheet.savingThrows.dex).toEqual({ proficient: false, bonus: 1 });
    expect(sheet.skills.perception).toEqual({ proficiency: 'proficient', bonus: 3 });
    expect(creature.passivePerception).toBe(13);
  });

  it('gives the casters spell slots, spells and save DCs', () => {
    const { creature, sheet } = SAMPLE_CHARACTERS.elara;
    expect(creatureResources(creature).slots).toEqual({ '1': 4, '2': 2 });
    expect(sheet.spellcasting).toEqual([{ source: 'Cleric', ability: 'Wisdom', saveDc: 13, attackBonus: 5 }]);
    expect(sheet.spells.find((s) => s.name === 'Spare the Dying')?.spell).toBe('srd-spare-the-dying');
    expect(creatureResources(SAMPLE_CHARACTERS.mirren.creature).slots).toEqual({ '1': 4, '2': 2 });
  });

  it('points every party member at its character', () => {
    expect(SAMPLE_PARTY.elara.creature.id).toBe(SAMPLE_CHARACTERS.elara.creature.id);
    expect(new Set(Object.values(SAMPLE_PARTY).map((m) => m.id)).size).toBe(3);
  });
});
