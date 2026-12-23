import { describe, expect, it } from 'vitest';
import { formatItemFile, parseItemFile, type Item } from '@/core/items';
import { formatSpellFile, parseSpellFile, type Spell } from '@/core/spells';
import {
  attunementCondition,
  attunementOf,
  checkItem,
  checkSpell,
  formatLevel,
  hasClass,
  isConcentration,
  ITEM_RARITIES,
  itemDraft,
  itemKind,
  itemOf,
  NEW_ITEM,
  NEW_SPELL,
  spellDraft,
  spellOf,
  toggleClass,
  withConcentration,
  withKnown,
} from './referenceForm';

const AT = '2026-11-23T10:00:00.000Z';

const CLOAK: Item = {
  id: 'srd-cloak-of-elvenkind',
  name: 'Cloak of Elvenkind',
  type: 'Wondrous Item',
  rarity: 'Uncommon',
  attunement: 'yes',
  cost: '',
  weight: '1 lb.',
  source: 'SRD 5.1',
  createdAt: AT,
  updatedAt: AT,
  description: 'While you wear this cloak…',
};

const BLESS: Spell = {
  id: 'srd-bless',
  name: 'Bless',
  level: 1,
  school: 'Enchantment',
  castingTime: '1 action',
  range: '30 feet',
  components: 'V, S, M (a sprinkling of holy water)',
  duration: 'Concentration, up to 1 minute',
  ritual: false,
  classes: ['Cleric', 'Paladin'],
  source: 'SRD 5.1',
  createdAt: null,
  updatedAt: null,
  description: 'You bless up to three creatures.',
};

describe('item form', () => {
  it('asks for a name before anything is stored', () => {
    expect(checkItem(NEW_ITEM)).toEqual({ fields: null, errors: { name: 'Enter a name' } });
    expect(checkItem({ ...NEW_ITEM, name: '   ' }).errors.name).toBe('Enter a name');
  });

  it('trims the header values and the end of the description', () => {
    const checked = checkItem({ ...NEW_ITEM, name: '  Test Blade ', cost: ' 50 gp', description: 'Sharp.\n\n' });
    expect(checked.errors).toEqual({});
    expect(checked.fields).toEqual({ ...NEW_ITEM, name: 'Test Blade', cost: '50 gp', description: 'Sharp.' });
  });

  it('names the field whose value would break the file header', () => {
    const checked = checkItem({ ...NEW_ITEM, name: 'Test Blade', type: 'Weapon\n(longsword)' });
    expect(checked.fields).toBeNull();
    expect(checked.errors).toEqual({ type: 'Must fit on one line' });
  });

  it('opens an entry unchanged', () => {
    const checked = checkItem(itemDraft(CLOAK));
    expect(itemOf(checked.fields!, CLOAK)).toEqual(CLOAK);
  });

  it('writes a file that reads back as the checked item', () => {
    const draft = { ...NEW_ITEM, name: 'Test Blade', rarity: 'Rare', attunement: 'by a fighter', description: 'Cuts.' };
    const item = { ...itemOf(checkItem(draft).fields!, null), id: 'test-blade', createdAt: AT, updatedAt: AT };
    expect(parseItemFile(formatItemFile(item), 'test-blade')).toEqual(item);
  });

  it('keeps id and time stamps of the entry it changes and leaves a new one without id', () => {
    const fields = checkItem({ ...itemDraft(CLOAK), name: 'Cloak of Shadows' }).fields!;
    expect(itemOf(fields, CLOAK)).toMatchObject({ id: CLOAK.id, createdAt: AT, name: 'Cloak of Shadows' });
    expect(itemOf(fields, null)).toMatchObject({ id: '', createdAt: null, updatedAt: null });
  });
});

describe('spell form', () => {
  it('asks for name and school, which the subtitle is made of', () => {
    expect(checkSpell(NEW_SPELL)).toEqual({
      fields: null,
      errors: { name: 'Enter a name', school: 'Pick a school' },
    });
  });

  it('accepts levels from cantrip to 9 only', () => {
    const named = { ...NEW_SPELL, name: 'Test Bolt', school: 'Evocation' };
    expect(checkSpell({ ...named, level: 0 }).errors).toEqual({});
    expect(checkSpell({ ...named, level: 9 }).errors).toEqual({});
    for (const level of [-1, 10, 1.5, Number.NaN]) {
      expect(checkSpell({ ...named, level }).errors).toEqual({ level: 'Pick a level from cantrip to 9' });
    }
  });

  it('reads the classes as a list, each once', () => {
    const draft = { ...NEW_SPELL, name: 'Test Bolt', school: 'Evocation', classes: ' Wizard, Sorcerer,, Wizard ' };
    expect(checkSpell(draft).fields?.classes).toEqual(['Wizard', 'Sorcerer']);
  });

  it('opens an entry unchanged', () => {
    const draft = spellDraft(BLESS);
    expect(draft.classes).toBe('Cleric, Paladin');
    expect(spellOf(checkSpell(draft).fields!, BLESS)).toEqual(BLESS);
  });

  it('writes a file that reads back as the checked spell', () => {
    const draft = { ...NEW_SPELL, name: 'Test Bolt', level: 0, school: 'Evocation', classes: 'Wizard', ritual: true };
    const spell = { ...spellOf(checkSpell(draft).fields!, null), id: 'test-bolt', createdAt: AT, updatedAt: AT };
    expect(parseSpellFile(formatSpellFile(spell), 'test-bolt')).toEqual(spell);
  });
});

describe('attunement', () => {
  it('is empty, "yes" or the condition', () => {
    expect(attunementOf(false, 'by a wizard')).toBe('');
    expect(attunementOf(true, '')).toBe('yes');
    expect(attunementOf(true, 'by a wizard')).toBe('by a wizard');
  });

  it('stays required while the condition is blank', () => {
    expect(attunementOf(true, '  ')).toBe('yes');
  });

  it('shows no condition for plain "yes"', () => {
    expect(attunementCondition('yes')).toBe('');
    expect(attunementCondition('')).toBe('');
    expect(attunementCondition('by a cleric')).toBe('by a cleric');
  });
});

describe('concentration', () => {
  it('is read from the duration as the books print it', () => {
    expect(isConcentration('Concentration, up to 1 minute')).toBe(true);
    expect(isConcentration('concentration up to 1 hour')).toBe(true);
    expect(isConcentration('Up to 1 minute')).toBe(false);
    expect(isConcentration('Instantaneous')).toBe(false);
  });

  it('is added in front of the duration and taken away again', () => {
    expect(withConcentration('Up to 1 minute', true)).toBe('Concentration, up to 1 minute');
    expect(withConcentration('Concentration, up to 1 minute', false)).toBe('Up to 1 minute');
    expect(withConcentration('Concentration, up to 1 minute', true)).toBe('Concentration, up to 1 minute');
    expect(withConcentration('1 hour', false)).toBe('1 hour');
  });

  it('stands alone while the duration is blank', () => {
    expect(withConcentration('', true)).toBe('Concentration');
    expect(withConcentration('Concentration', false)).toBe('');
  });
});

describe('class list', () => {
  it('adds a class and removes a listed one, whatever its case', () => {
    expect(toggleClass('', 'Bard')).toBe('Bard');
    expect(toggleClass('Wizard', 'Bard')).toBe('Wizard, Bard');
    expect(toggleClass('wizard, Sorcerer', 'Wizard')).toBe('Sorcerer');
  });

  it('knows the listed classes', () => {
    expect(hasClass('wizard, Bard', 'Wizard')).toBe(true);
    expect(hasClass('Wizard, Bard', 'War')).toBe(false);
  });
});

describe('field options', () => {
  it('lists the defaults in their order, then what else the library holds', () => {
    expect(withKnown(ITEM_RARITIES, ['Rare', 'Varies', '', 'Unique', 'Varies'])).toEqual([
      ...ITEM_RARITIES,
      'Unique',
      'Varies',
    ]);
  });

  it('groups item types by the part before details', () => {
    expect(itemKind({ type: 'Weapon (martial melee)' })).toBe('Weapon');
    expect(itemKind({ type: 'Wondrous Item' })).toBe('Wondrous Item');
  });

  it('names spell levels', () => {
    expect(formatLevel(0)).toBe('Cantrip');
    expect(formatLevel('3')).toBe('Level 3');
  });
});
