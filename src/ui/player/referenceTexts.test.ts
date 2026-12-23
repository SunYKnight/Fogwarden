import { describe, expect, it } from 'vitest';
import { createCreature } from '@/core/model';
import { sheetFromCreature } from '@/core/rules/characterSheet';
import type { CharacterDetails } from '@/sync/protocol';
import { itemReference, spellReference } from './referenceTexts';

const sheet = sheetFromCreature(createCreature('Mirren'));
const details: CharacterDetails = {
  sheet: {
    ...sheet,
    spells: [
      { name: 'Guiding Bolt', level: 1, status: 'prepared', source: 'Cleric', spell: 'srd-guiding-bolt' },
      { name: 'Sacred Flame', level: 0, status: 'known', source: 'Cleric', spell: 'srd-sacred-flame' },
      { name: 'Homebrew Hex', level: 2, status: 'known', source: 'Cleric', spell: null },
    ],
  },
  spells: {
    'srd-guiding-bolt': {
      school: 'Evocation',
      castingTime: '1 action',
      range: '120 feet',
      components: 'V, S',
      duration: '1 round',
      ritual: false,
      description: 'A flash of light streaks toward a creature.',
    },
  },
  items: {
    'Cloak of Protection': {
      type: 'Wondrous item',
      rarity: 'Uncommon',
      attunement: 'yes',
      description: '+1 to AC and saving throws.',
    },
  },
};

describe('spellReference', () => {
  it('gives level, school, casting facts and description of a spell the DM sent', () => {
    expect(spellReference(details, 'srd-guiding-bolt')).toEqual({
      subtitle: '1st-level evocation',
      facts: [
        ['Casting time', '1 action'],
        ['Range', '120 feet'],
        ['Components', 'V, S'],
        ['Duration', '1 round'],
      ],
      description: 'A flash of light streaks toward a creature.',
    });
  });

  it('is null for spells without library text, without id and for inherited keys', () => {
    expect(spellReference(details, 'srd-sacred-flame')).toBeNull();
    expect(spellReference(details, null)).toBeNull();
    expect(spellReference(details, 'constructor')).toBeNull();
    expect(spellReference(null, 'srd-guiding-bolt')).toBeNull();
  });
});

describe('itemReference', () => {
  it('gives type, rarity, attunement and description of an item the DM sent, by its sheet name', () => {
    expect(itemReference(details, 'Cloak of Protection')).toEqual({
      subtitle: 'Wondrous item, uncommon (requires attunement)',
      facts: [],
      description: '+1 to AC and saving throws.',
    });
  });

  it('is null for other items, for sheets sent without item texts and for inherited keys', () => {
    expect(itemReference(details, 'Rope')).toBeNull();
    expect(itemReference(details, 'toString')).toBeNull();
    expect(itemReference({ sheet, spells: {} }, 'Cloak of Protection')).toBeNull();
    expect(itemReference(null, 'Cloak of Protection')).toBeNull();
  });
});
