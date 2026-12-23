import { describe, expect, it } from 'vitest';
import { optionDetail, optionInfo, optionLabel, startingEquipmentText } from './elementInfo';
import { equipmentCatalog, withItemAdded, withItemChanged } from './equipment';
import { fixtureElements } from './fixtures/elements';
import { facetValues, filterRows, type PickerRow } from './picker';

const { index, byType } = fixtureElements();
const always = () => true;

function info(row: PickerRow) {
  return optionInfo(index, row.id, row.name, row.source);
}

function rowsOf(type: string): PickerRow[] {
  return (byType.get(type) ?? []).map((e) => ({
    id: e.attributes.id ?? '',
    name: e.attributes.name ?? '',
    source: e.attributes.source ?? '',
  }));
}

describe('builder option info', () => {
  it('gives every kind of element a list line and filter values', () => {
    expect(optionInfo(index, 'ID_T_CLASS_RANGER', '', '')).toMatchObject({
      short: 'A warrior who uses martial prowess and nature magic.',
      source: 'Test Book',
    });
    expect(optionInfo(index, 'ID_T_ARCHERY', '', '').short).toBe('+2 to attack rolls with ranged weapons.');
    expect(optionInfo(index, 'ID_T_RACE_ELF', '', '').short).toBe('Elves are a magical people of otherworldly grace.');
    expect(optionInfo(index, 'ID_T_SPELL_HUNTERS_MARK', '', '')).toMatchObject({
      short: 'Level 1 Divination · 1 bonus action · 90 feet · Concentration',
      facets: { level: 'Level 1', school: 'Divination', source: 'Test Book', kind: '' },
    });
    expect(optionInfo(index, 'ID_T_SPELL_MAGE_HAND', '', '')).toMatchObject({
      short: 'Conjuration cantrip · 1 action · 30 feet',
      facets: { level: 'Cantrip' },
    });
    expect(optionInfo(index, 'ID_T_LONGBOW', '', '')).toMatchObject({
      short: '1d8 piercing · range 150/600 · 50 gp',
      facets: { kind: 'Weapons', category: 'Weapons' },
    });
    expect(optionInfo(index, 'ID_T_LEATHER', '', '').short).toBe('Light · AC 11 + Dex modifier · 10 gp');
    expect(optionInfo(index, 'ID_T_BAG', '', '')).toMatchObject({
      short: 'Wondrous Items · Uncommon',
      facets: { kind: 'Magic items', category: 'Wondrous Items', source: 'Other Book' },
    });
    // A personality line is no element: its text and nothing else.
    expect(optionInfo(index, 'I was raised by wolves.', 'I was raised by wolves.', '')).toMatchObject({
      short: '',
      haystack: 'i was raised by wolves.  ',
    });
  });

  it('tells what an element grants, following its traits, and shows its facts and description', () => {
    const elf = optionDetail(index, 'ID_T_RACE_ELF', always);
    expect(elf?.grants).toEqual([
      { label: 'Ability scores', items: ['Dexterity +2'] },
      { label: 'Size', items: ['Medium'] },
      { label: 'Speed', items: ['30 ft.'] },
      { label: 'Proficiencies', items: ['Longbow'] },
      { label: 'Languages', items: ['Elvish'] },
      { label: 'Features', items: ['Elf Weapon Training'] },
      { label: 'Choices', items: ['Subrace'] },
    ]);
    expect(elf?.markdown).toBe('Elves are a magical people of otherworldly grace.\n\nThey love nature.');
    const ranger = optionDetail(index, 'ID_T_CLASS_RANGER', always);
    expect(ranger?.facts).toEqual([{ label: 'Hit die', value: 'd10' }]);
    expect(ranger?.grants.find((g) => g.label === 'Features')?.items).toEqual([
      'Fighting Style (level 2)',
      'Spellcasting (level 2)',
      'Ranger Archetype (level 3)',
      'Ability Score Improvement (level 4)',
    ]);
    // Choices of later features come with the feature, so only the class's own is listed.
    expect(ranger?.grants.find((g) => g.label === 'Choices')?.items).toEqual(['Skill Proficiency (Ranger) (2)']);
    // Rules whose requirements fail for the build are left out.
    expect(optionDetail(index, 'ID_T_RACE_ELF', () => false)?.grants).toEqual([]);
    expect(optionDetail(index, 'ID_T_SPELL_HUNTERS_MARK', always)?.facts).toEqual([
      { label: 'Level', value: 'Level 1' },
      { label: 'School', value: 'Divination' },
      { label: 'Casting time', value: '1 bonus action' },
      { label: 'Range', value: '90 feet' },
      { label: 'Components', value: 'V' },
      { label: 'Duration', value: 'Concentration, up to 1 hour' },
      { label: 'Spell lists', value: 'Ranger' },
    ]);
    expect(optionDetail(index, 'ID_T_FEAT_SHARP', always)?.facts).toEqual([
      { label: 'Prerequisite', value: 'Dexterity 18 or higher' },
    ]);
    expect(optionDetail(index, 'I was raised by wolves.', always)).toBeNull();
  });

  it('finds the starting equipment a description names', () => {
    const detail = (id: string) => optionDetail(index, id, always)?.markdown ?? '';
    expect(startingEquipmentText(detail('ID_T_CLASS_RANGER'))).toBe(
      'You start with the following equipment:\n\n- A longbow and a quiver of 20 arrows',
    );
    expect(startingEquipmentText(detail('ID_T_BACKGROUND_OUTLANDER'))).toBe(
      '**Equipment:** A staff and a hunting trap',
    );
    expect(startingEquipmentText('> | **Starting Equipment** | _Choose A or B:_ (A) Scimitar; or (B) 150 GP |')).toBe(
      '**Starting Equipment** _Choose A or B:_ (A) Scimitar; or (B) 150 GP',
    );
    expect(startingEquipmentText(detail('ID_T_RACE_ELF'))).toBe('');
  });
});

describe('builder picker lists', () => {
  const spells = rowsOf('Spell');

  it('searches names, books and keywords and filters by facet', () => {
    const names = (query: string, filters = {}) => filterRows(spells, info, query, filters).map((r) => r.name);
    expect(names('')).toHaveLength(4);
    // Typed apostrophes find the typographic ones of the books.
    expect(names("hunter's")).toEqual(['Hunter’s Mark']);
    expect(names('quarry')).toEqual(['Hunter’s Mark']);
    expect(names('other')).toEqual(['Cure Wounds']);
    expect(names('', { level: 'Level 1', school: 'Evocation' })).toEqual(['Cure Wounds']);
    expect(names('mark', { level: 'Cantrip' })).toEqual([]);
    expect(names('', { source: '' })).toHaveLength(4);
  });

  it('puts the rows named like the search first', () => {
    const row = (name: string): PickerRow => ({ id: name, name, source: '' });
    const races = ['Astral Elf', 'Elf', 'Elf (Variant)', 'Half-Elf', 'Dwarf'].map(row);
    expect(filterRows(races, info, 'elf', {}).map((r) => r.name)).toEqual([
      'Elf',
      'Elf (Variant)',
      'Astral Elf',
      'Half-Elf',
    ]);
    expect(filterRows(races, info, '', {})).toEqual(races);
  });

  it('shows proficiencies without their kind', () => {
    expect(optionLabel('Weapon Proficiency (Longbow)')).toBe('Longbow');
    expect(optionLabel('Tool Proficiency (Thieves’ tools)')).toBe('Thieves’ tools');
    expect(optionLabel('Saving Throw Proficiency (Strength)')).toBe('Strength saves');
    expect(optionLabel('Skill Expertise (Stealth)')).toBe('Expertise in Stealth');
    expect(optionLabel('Stealth')).toBe('Stealth');
    expect(optionLabel('Hunter’s Mark (2024)')).toBe('Hunter’s Mark (2024)');
  });

  it('lists the filter values of a list in reading order', () => {
    expect(facetValues(spells, info, 'level')).toEqual(['Cantrip', 'Level 1']);
    expect(facetValues(spells, info, 'school')).toEqual(['Conjuration', 'Divination', 'Evocation', 'Transmutation']);
    expect(facetValues(spells, info, 'kind')).toEqual([]);
  });

  it('lists the equipment catalogue and adds, counts and equips items', () => {
    const catalog = equipmentCatalog(byType);
    expect(catalog.map((r) => r.name)).toEqual(['Arrows', 'Bag of Holding', 'Leather', 'Longbow']);
    expect(facetValues(catalog, info, 'kind')).toEqual(['Armor', 'Gear', 'Magic items', 'Weapons']);
    const bow = { id: 'ID_T_LONGBOW', name: 'Longbow' };
    const one = withItemAdded([], bow);
    expect(one).toEqual([{ ...bow, quantity: 1, equipped: false, source: null }]);
    expect(withItemAdded(one, bow)[0]?.quantity).toBe(2);
    expect(withItemAdded(one, { id: 'ID_T_ARROWS', name: 'Arrows' })).toHaveLength(2);
    expect(withItemChanged(one, 0, { equipped: true })[0]).toMatchObject({ quantity: 1, equipped: true });
    expect(withItemChanged(one, 0, { quantity: 0 })[0]?.quantity).toBe(1);
    expect(withItemChanged(one, 0, { quantity: 20 })[0]?.quantity).toBe(20);
  });
});
