import { describe, expect, it } from 'vitest';
import { parseSpellList } from './spellList';

const names = (line: string) => parseSpellList(line)?.parts.flatMap((p) => (p.name === null ? [] : [p.name]));

describe('parseSpellList', () => {
  it('splits a slot line into its label, spells and separators', () => {
    expect(parseSpellList('1st level (4 slots): bless, cure wounds')).toEqual({
      label: '1st level (4 slots): ',
      parts: [
        { text: 'bless', name: 'bless' },
        { text: ', ', name: null },
        { text: 'cure wounds', name: 'cure wounds' },
      ],
    });
  });

  it('reads cantrips, innate and pact magic lines', () => {
    expect(names('Cantrips (at will): mage hand, ray of frost')).toEqual(['mage hand', 'ray of frost']);
    expect(names('At will: detect magic')).toEqual(['detect magic']);
    expect(names('3/day each: fly, fireball')).toEqual(['fly', 'fireball']);
    expect(names('- 1st–5th level (3 5th-level slots): hex')).toEqual(['hex']);
  });

  it('looks a spell up without its note or mark and keeps the text as written', () => {
    expect(parseSpellList('1/day: mage armor (self only), shield*.')?.parts).toEqual([
      { text: 'mage armor (self only)', name: 'mage armor' },
      { text: ', ', name: null },
      { text: 'shield*.', name: 'shield' },
    ]);
  });

  it('leaves prose alone', () => {
    expect(parseSpellList('Elara is a 3rd-level spellcaster. Its spellcasting ability is Wisdom.')).toBeNull();
    expect(parseSpellList('The lich has the following wizard spells prepared:')).toBeNull();
    expect(parseSpellList('')).toBeNull();
  });
});
