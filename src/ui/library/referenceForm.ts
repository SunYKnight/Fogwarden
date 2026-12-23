import { z } from 'zod';
import { splitList } from '@/core/frontMatter';
import type { Item } from '@/core/items';
import type { Spell } from '@/core/spells';

/**
 * What the item and spell editors of the Compendium work on: the form values, their checks and the helpers
 * for the fields whose text carries more than one fact (attunement, concentration, classes).
 */

/** Library kinds the Compendium edits in a dialog. */
export type ReferenceKind = 'item' | 'spell';

type Stamps = 'id' | 'createdAt' | 'updatedAt';

/** The item form: an item without id and time stamps. */
export type ItemDraft = Omit<Item, Stamps>;

/** A checked spell form. */
export type SpellFields = Omit<Spell, Stamps>;

/** The spell form; the classes stay as typed ("Wizard, Sorcerer") until they are checked. */
export interface SpellDraft extends Omit<SpellFields, 'classes'> {
  classes: string;
}

/** Rarities in the order of the rules; mundane items have none. */
export const ITEM_RARITIES: readonly string[] = ['Common', 'Uncommon', 'Rare', 'Very Rare', 'Legendary', 'Artifact'];
export const ITEM_TYPES: readonly string[] = [
  'Adventuring Gear',
  'Armor',
  'Potion',
  'Ring',
  'Rod',
  'Scroll',
  'Staff',
  'Tools',
  'Wand',
  'Weapon',
  'Wondrous Item',
];
export const SPELL_LEVELS: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
export const SPELL_SCHOOLS: readonly string[] = [
  'Abjuration',
  'Conjuration',
  'Divination',
  'Enchantment',
  'Evocation',
  'Illusion',
  'Necromancy',
  'Transmutation',
];
export const SPELL_CLASSES: readonly string[] = [
  'Artificer',
  'Bard',
  'Cleric',
  'Druid',
  'Paladin',
  'Ranger',
  'Sorcerer',
  'Warlock',
  'Wizard',
];
export const CASTING_TIMES: readonly string[] = [
  '1 action',
  '1 bonus action',
  '1 reaction',
  '1 minute',
  '10 minutes',
  '1 hour',
];
export const SPELL_RANGES: readonly string[] = [
  'Self',
  'Touch',
  '30 feet',
  '60 feet',
  '90 feet',
  '120 feet',
  '150 feet',
  '300 feet',
  '1 mile',
  'Sight',
  'Unlimited',
];
export const SPELL_DURATIONS: readonly string[] = [
  'Instantaneous',
  '1 round',
  'Concentration, up to 1 minute',
  '1 minute',
  'Concentration, up to 10 minutes',
  '10 minutes',
  'Concentration, up to 1 hour',
  '1 hour',
  '8 hours',
  '24 hours',
  'Until dispelled',
];

/** Source of new entries, as new creatures have it. */
const OWN_SOURCE = 'Custom';

export const NEW_ITEM: ItemDraft = {
  name: '',
  type: '',
  rarity: '',
  attunement: '',
  cost: '',
  weight: '',
  source: OWN_SOURCE,
  description: '',
};

export const NEW_SPELL: SpellDraft = {
  name: '',
  level: 1,
  school: '',
  castingTime: '1 action',
  range: '',
  components: 'V, S',
  duration: 'Instantaneous',
  ritual: false,
  classes: '',
  source: OWN_SOURCE,
  description: '',
};

export function itemDraft(item: Item): ItemDraft {
  return {
    name: item.name,
    type: item.type,
    rarity: item.rarity,
    attunement: item.attunement,
    cost: item.cost,
    weight: item.weight,
    source: item.source,
    description: item.description,
  };
}

export function spellDraft(spell: Spell): SpellDraft {
  return {
    name: spell.name,
    level: spell.level,
    school: spell.school,
    castingTime: spell.castingTime,
    range: spell.range,
    components: spell.components,
    duration: spell.duration,
    ritual: spell.ritual,
    classes: spell.classes.join(', '),
    source: spell.source,
    description: spell.description,
  };
}

/** `fields` as the entry `base` with its id and time stamps; a new entry gets its id when it is saved. */
export function itemOf(fields: ItemDraft, base: Item | null): Item {
  return { id: '', createdAt: null, updatedAt: null, ...base, ...fields };
}

/** `fields` as the entry `base` with its id and time stamps; a new entry gets its id when it is saved. */
export function spellOf(fields: SpellFields, base: Spell | null): Spell {
  return { id: '', createdAt: null, updatedAt: null, ...base, ...fields };
}

/** Classes of a comma list, each once. */
export function classList(text: string): string[] {
  return [...new Set(splitList(text))];
}

/** Whether the comma list `text` names class `name`, whatever its case. */
export function hasClass(text: string, name: string): boolean {
  const wanted = name.toLowerCase();
  return classList(text).some((c) => c.toLowerCase() === wanted);
}

/** The comma list `text` with class `name` added, or removed when it is listed. */
export function toggleClass(text: string, name: string): string {
  const wanted = name.toLowerCase();
  const classes = classList(text);
  const kept = classes.filter((c) => c.toLowerCase() !== wanted);
  return (kept.length < classes.length ? kept : [...classes, name]).join(', ');
}

/** Header values are trimmed when read back and take one line each in the file. */
const line = z
  .string()
  .trim()
  .regex(/^[^\r\n]*$/, 'Must fit on one line');
const name = line.min(1, 'Enter a name');
// The file format drops a trailing newline; other trailing space is no content.
const description = z.string().transform((text) => text.trimEnd());
const LEVEL_ERROR = 'Pick a level from cantrip to 9';

/**
 * The items file format takes any text; these are the rules of the form. Items and spells have no schema in
 * `src/core`, where files are checked while they are parsed.
 */
export const itemFormSchema = z.object({
  name,
  type: line,
  rarity: line,
  attunement: line,
  cost: line,
  weight: line,
  source: line,
  description,
});

export const spellFormSchema = z.object({
  name,
  level: z.number({ error: LEVEL_ERROR }).int(LEVEL_ERROR).min(0, LEVEL_ERROR).max(9, LEVEL_ERROR),
  // Without a school the subtitle reads "1st-level " and " cantrip".
  school: line.min(1, 'Pick a school'),
  castingTime: line,
  range: line,
  components: line,
  duration: line,
  ritual: z.boolean(),
  classes: line.transform(classList),
  source: line,
  description,
});

export interface Checked<D, F> {
  /** The values to store; null while a field has a problem. */
  fields: F | null;
  /** First problem of each field. */
  errors: Partial<Record<keyof D, string>>;
}

function check<D extends object, F>(schema: z.ZodType<F>, draft: D): Checked<D, F> {
  const result = schema.safeParse(draft);
  const errors: Partial<Record<keyof D, string>> = {};
  for (const issue of result.success ? [] : result.error.issues) {
    const field = issue.path[0] as keyof D;
    errors[field] ??= issue.message;
  }
  return { fields: result.success ? result.data : null, errors };
}

export function checkItem(draft: ItemDraft): Checked<ItemDraft, ItemDraft> {
  return check(itemFormSchema, draft);
}

export function checkSpell(draft: SpellDraft): Checked<SpellDraft, SpellFields> {
  return check(spellFormSchema, draft);
}

/** "Weapon (martial melee)" → "Weapon": filters and suggestions group by the part before details. */
export function itemKind(item: Pick<Item, 'type'>): string {
  return item.type.replace(/\s*\(.*$/, '');
}

/** "Cantrip", "Level 3"; takes the text of a filter value too. */
export function formatLevel(level: number | string): string {
  return String(level) === '0' ? 'Cantrip' : `Level ${level}`;
}

/**
 * Options of a field: `defaults` in their order, then the other values the library holds, sorted. Values are
 * kept as written, so a select always has the option an entry already uses.
 */
export function withKnown(defaults: readonly string[], known: string[]): string[] {
  const extra = new Set(known.filter((value) => value !== '' && !defaults.includes(value)));
  return [...defaults, ...[...extra].sort((a, b) => a.localeCompare(b))];
}

/** The condition of an item's attunement ("by a spellcaster"); empty for none and for plain "yes". */
export function attunementCondition(attunement: string): string {
  return attunement === 'yes' ? '' : attunement;
}

/** An item's `attunement`: empty, "yes" or the condition. */
export function attunementOf(required: boolean, condition: string): string {
  // A blank condition must not read as "no attunement" once it is trimmed.
  const text = condition.trim() === '' ? 'yes' : condition;
  return required ? text : '';
}

const CONCENTRATION = /^\s*concentration\b[,\s]*/i;

/** Whether a duration is printed as "Concentration, up to 1 minute". */
export function isConcentration(duration: string): boolean {
  return CONCENTRATION.test(duration);
}

/** `duration` with or without the "Concentration, " the books print in front of it. */
export function withConcentration(duration: string, on: boolean): string {
  const rest = duration.replace(CONCENTRATION, '').trim();
  const first = rest.slice(0, 1);
  const held = rest === '' ? 'Concentration' : `Concentration, ${first.toLowerCase()}${rest.slice(1)}`;
  return on ? held : `${first.toUpperCase()}${rest.slice(1)}`;
}

/** Facts under an item's subtitle; blank ones are not shown. */
export function itemFacts(item: Pick<Item, 'cost' | 'weight' | 'source'>): [string, string][] {
  return [
    ['Cost', item.cost],
    ['Weight', item.weight],
    ['Source', item.source],
  ];
}

type SpellFactKeys = 'castingTime' | 'range' | 'components' | 'duration' | 'classes' | 'source';

/** Facts under a spell's subtitle; blank ones are not shown. */
export function spellFacts(spell: Pick<Spell, SpellFactKeys>): [string, string][] {
  return [
    ['Casting time', spell.castingTime],
    ['Range', spell.range],
    ['Components', spell.components],
    ['Duration', spell.duration],
    ['Classes', spell.classes.join(', ')],
    ['Source', spell.source],
  ];
}
