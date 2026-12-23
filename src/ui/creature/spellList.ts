/**
 * Spell lists of a Spellcasting trait, e.g. "1st level (4 slots): bless, cure wounds" or "3/day each: fly", so a
 * stat block can link each spell to the library.
 */

/** A spell as the stat block writes it with the name to look up, or the text between two spells (`name` null). */
export interface SpellListPart {
  text: string;
  name: string | null;
}

export interface SpellList {
  /** Everything up to the first spell, e.g. "Cantrips (at will): ". */
  label: string;
  parts: SpellListPart[];
}

const ORDINAL = String.raw`\d+(?:st|nd|rd|th)`;
const HEADINGS = [
  'cantrips',
  // "1st level" and a warlock's "1st–5th level".
  String.raw`${ORDINAL}(?:\s*[-–]\s*${ORDINAL})?[ -]level`,
  'at will',
  String.raw`\d+\/(?:day|rest)`,
];
const LIST_LINE = new RegExp(String.raw`^(\s*(?:[-•*]\s+)?(?:${HEADINGS.join('|')})[^:]*:\s*)(\S.*)$`, 'i');

/** "mage armor (self only)*" → "mage armor": notes and marks are not part of the spell's name. */
function spellName(text: string): string | null {
  const name = text
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/[*.]+$/, '')
    .trim();
  return name === '' ? null : name;
}

/** The spell list of one line of a Spellcasting trait; null for prose. */
export function parseSpellList(line: string): SpellList | null {
  const match = LIST_LINE.exec(line);
  return match
    ? {
        label: match[1]!,
        // The separators are captured, so every second piece is one.
        parts: match[2]!
          .split(/(,\s*)/)
          .map((text, i) => ({ text, name: i % 2 === 1 ? null : spellName(text) }))
          .filter((part) => part.text !== ''),
      }
    : null;
}
