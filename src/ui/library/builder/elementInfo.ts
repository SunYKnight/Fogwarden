import { internalSupports, type AuroraIndex } from '@/core/import/aurora';
import { AURORA_ABILITIES, auroraSpellLevel } from '@/core/import/auroraBuilder';
import { auroraMarkdown } from '@/core/import/auroraMarkdown';
import { childElements, firstChild, textOf, type XmlElement } from '@/core/xml';

/**
 * What the builder's pickers show of an Aurora element before it is chosen: a line for the list, the values
 * to filter by, and for the detail pane its facts, what its rules grant and the description. Read from the
 * element alone, so it holds for elements that are not in the build yet.
 */

export type FacetKey = 'source' | 'level' | 'school' | 'kind' | 'category';

export interface OptionInfo {
  /** One line under the name in a list. */
  short: string;
  source: string;
  /** Filter value per facet; '' where the facet does not apply. */
  facets: Record<FacetKey, string>;
  /** Lower-case text the search matches. */
  haystack: string;
}

export interface OptionDetail {
  facts: { label: string; value: string }[];
  /** What the element's rules add, by kind: ability scores, proficiencies, traits, choices … */
  grants: { label: string; items: string[] }[];
  /** The description as Markdown. */
  markdown: string;
}

const SHORT_LENGTH = 160;
const GRANT_DEPTH = 3;
const KINDS: Record<string, string> = { Weapon: 'Weapons', Armor: 'Armor', Item: 'Gear', 'Magic Item': 'Magic items' };
const FEATURE_TYPES = [
  'Racial Trait',
  'Class Feature',
  'Archetype Feature',
  'Background Feature',
  'Feat Feature',
  'Feat',
  'Vision',
];
const NO_ELEMENT: XmlElement = { name: 'element', attributes: {}, children: [] };
const cache = new WeakMap<XmlElement, OptionInfo>();

function setElement(element: XmlElement, name: string): XmlElement | undefined {
  return childElements(firstChild(element, 'setters') ?? element, 'set').find((s) => s.attributes.name === name);
}

function oneLine(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > SHORT_LENGTH ? `${flat.slice(0, SHORT_LENGTH - 1).trimEnd()}…` : flat;
}

function joined(parts: string[]): string {
  return parts.filter((part) => part !== '').join(' · ');
}

/** "Cantrip" or "Level 3". */
export function spellLevelLabel(level: number): string {
  return level === 0 ? 'Cantrip' : `Level ${level}`;
}

function costText(element: XmlElement): string {
  const cost = setElement(element, 'cost');
  const amount = textOf(cost).trim();
  // Magic items without a price carry a cost of 0.
  return amount === '' || Number(amount) === 0 ? '' : `${amount} ${cost?.attributes.currency ?? 'gp'}`;
}

function damageText(element: XmlElement): string {
  const damage = setElement(element, 'damage');
  return `${textOf(damage).trim()} ${damage?.attributes.type ?? ''}`.trim();
}

function shortText(element: XmlElement): string {
  const set = (name: string) => textOf(setElement(element, name)).trim();
  const type = element.attributes.type ?? '';
  let text: string;
  if (type === 'Spell') {
    const level = auroraSpellLevel(element);
    text = joined([
      (level === 0 ? `${set('school')} cantrip` : `${spellLevelLabel(level)} ${set('school')}`).trim(),
      set('time'),
      set('range'),
      set('isConcentration') === 'true' ? 'Concentration' : '',
      set('isRitual') === 'true' ? 'Ritual' : '',
    ]);
  } else if (type === 'Weapon') {
    text = joined([damageText(element), set('range') === '' ? '' : `range ${set('range')}`, costText(element)]);
  } else if (type === 'Armor') {
    text = joined([set('armor'), set('armorClass') === '' ? '' : `AC ${set('armorClass')}`, costText(element)]);
  } else if (type in KINDS) {
    const attunement = set('attunement') === 'true' ? 'Attunement' : '';
    text = joined([set('category'), set('rarity'), attunement, costText(element)]);
  } else {
    const sheet = textOf(firstChild(firstChild(element, 'sheet') ?? NO_ELEMENT, 'description'));
    const description = firstChild(element, 'description');
    const first = description ? (childElements(description).find((c) => textOf(c).trim() !== '') ?? description) : null;
    text = set('short') || sheet.trim() || (first ? textOf(first) : '');
  }
  return oneLine(text);
}

/** List line, source and filter values of an option; `name` and `source` serve options that are no element. */
export function optionInfo(index: AuroraIndex, id: string, name: string, source: string): OptionInfo {
  const element = index.get(id);
  let info = element ? cache.get(element) : undefined;
  if (!info) {
    const type = element?.attributes.type ?? '';
    const spell = type === 'Spell';
    const book = element?.attributes.source ?? source;
    const school = element && spell ? textOf(setElement(element, 'school')).trim() : '';
    info = {
      short: element ? shortText(element) : '',
      source: book,
      facets: {
        source: book,
        level: element && spell ? spellLevelLabel(auroraSpellLevel(element)) : '',
        // The books write "enchantment" and "Enchantment".
        school: school.charAt(0).toUpperCase() + school.slice(1),
        kind: KINDS[type] ?? '',
        category: element && type in KINDS ? textOf(setElement(element, 'category')).trim() : '',
      },
      haystack: `${element?.attributes.name ?? name} ${book} ${element ? textOf(setElement(element, 'keywords')) : ''}`
        .toLowerCase()
        .replace(/[’‘]/g, "'"),
    };
    if (element) {
      cache.set(element, info);
    }
  }
  return info;
}

function facts(element: XmlElement): OptionDetail['facts'] {
  const set = (name: string) => textOf(setElement(element, name)).trim();
  const type = element.attributes.type ?? '';
  const material = set('materialComponent');
  const components = [
    set('hasVerbalComponent') === 'true' ? 'V' : '',
    set('hasSomaticComponent') === 'true' ? 'S' : '',
    set('hasMaterialComponent') === 'true' ? `M${material === '' ? '' : ` (${material})`}` : '',
  ].filter((c) => c !== '');
  const weapon = type === 'Weapon';
  const rows: [string, string][] =
    type === 'Spell'
      ? [
          ['Level', `${spellLevelLabel(auroraSpellLevel(element))}${set('isRitual') === 'true' ? ' (ritual)' : ''}`],
          ['School', set('school')],
          ['Casting time', set('time')],
          ['Range', set('range')],
          ['Components', components.join(', ')],
          ['Duration', set('duration')],
          [
            'Spell lists',
            textOf(firstChild(element, 'supports'))
              .replace(/\s*,\s*/g, ', ')
              .trim(),
          ],
        ]
      : [
          ['Hit die', set('hd')],
          ['Damage', weapon ? damageText(element) : ''],
          ['Range', weapon ? set('range') : ''],
          ['Properties', weapon ? internalSupports(element, 'ID_INTERNAL_WEAPON_PROPERTY_').join(', ') : ''],
          ['Armor', type === 'Armor' ? set('armor') : ''],
          ['Armor class', set('armorClass')],
          ['Stealth', set('stealth')],
          ['Strength', type === 'Armor' ? set('strength') : ''],
          ['Category', type in KINDS ? set('category') : ''],
          ['Rarity', set('rarity')],
          ['Attunement', set('attunement') === 'true' ? 'required' : ''],
          ['Cost', costText(element)],
          ['Weight', type in KINDS ? set('weight') : ''],
        ];
  return [...rows, ['Prerequisite', textOf(firstChild(element, 'prerequisite')).trim()] as [string, string]]
    .filter(([, value]) => value !== '')
    .map(([label, value]) => ({ label, value }));
}

interface Grants {
  abilities: string[];
  speed: string[];
  size: string[];
  proficiencies: string[];
  languages: string[];
  features: string[];
  spells: string[];
  choices: string[];
}

/**
 * An option's name as shown: Aurora's proficiency names without their kind ("Weapon Proficiency (Longbow)" →
 * "Longbow", "Saving Throw Proficiency (Strength)" → "Strength saves"); every other name as it is.
 */
export function optionLabel(name: string): string {
  const parts = /^(Weapon|Armor|Tool|Saving Throw) Proficiency \((.+)\)$/.exec(name);
  const expertise = /^(?:Skill|Tool) Expertise \((.+)\)$/.exec(name);
  return expertise
    ? `Expertise in ${expertise[1]}`
    : parts
      ? `${parts[2]}${parts[1] === 'Saving Throw' ? ' saves' : ''}`
      : name;
}

/**
 * Adds what `element`'s rules give to `out`. Granted traits and features are followed, so the proficiencies
 * and spells they bring show; a proficiency group is named, not unfolded into its members.
 */
function collect(
  index: AuroraIndex,
  element: XmlElement,
  met: (requirements: string) => boolean,
  out: Grants,
  at: { depth: number; level: number; seen: Set<XmlElement> },
): void {
  const rules = childElements(firstChild(element, 'rules') ?? NO_ELEMENT).filter((r) =>
    met(r.attributes.requirements ?? ''),
  );
  for (const rule of rules) {
    const level = Math.max(at.level, Number(rule.attributes.level) || 1);
    const later = level > 1 ? ` (level ${level})` : '';
    const name = (rule.attributes.name ?? '').toLowerCase();
    const value = rule.attributes.value ?? '';
    const target = index.get(rule.attributes.id ?? '');
    const type = rule.attributes.type ?? target?.attributes.type ?? '';
    const targetName = target?.attributes.name ?? rule.attributes.name ?? '';
    if (rule.name === 'stat' && AURORA_ABILITIES.some((a) => a === name) && /^-?\d+$/.test(value)) {
      const sign = Number(value) >= 0 ? '+' : '';
      out.abilities.push(`${name.charAt(0).toUpperCase()}${name.slice(1)} ${sign}${value}${later}`);
    } else if (rule.name === 'stat' && name === 'innate speed' && rule.attributes.bonus === 'base') {
      out.speed.push(`${value} ft.${later}`);
    } else if (rule.name === 'select' && type !== 'List' && (at.depth === 0 || level <= 1)) {
      // Choices of later features come when the feature does.
      const number = Number(rule.attributes.number) || 1;
      out.choices.push(`${rule.attributes.name ?? type}${number > 1 ? ` (${number})` : ''}${later}`);
    } else if (rule.name === 'grant' && target) {
      const list =
        type === 'Proficiency'
          ? out.proficiencies
          : type === 'Language'
            ? out.languages
            : type === 'Spell'
              ? out.spells
              : type === 'Size'
                ? out.size
                : FEATURE_TYPES.includes(type) && at.depth === 0
                  ? out.features
                  : null;
      list?.push(`${type === 'Proficiency' ? optionLabel(targetName) : targetName}${later}`);
      if (FEATURE_TYPES.includes(type) && at.depth + 1 < GRANT_DEPTH && !at.seen.has(target)) {
        at.seen.add(target);
        collect(index, target, met, out, { depth: at.depth + 1, level, seen: at.seen });
      }
    }
  }
}

/**
 * Facts, grants and description of the element `id`; null for an option that is no element (a personality
 * line). `met` decides the requirements of single rules against the current build.
 */
export function optionDetail(
  index: AuroraIndex,
  id: string,
  met: (requirements: string) => boolean,
): OptionDetail | null {
  const element = index.get(id);
  let detail: OptionDetail | null = null;
  if (element) {
    const out: Grants = {
      abilities: [],
      speed: [],
      size: [],
      proficiencies: [],
      languages: [],
      features: [],
      spells: [],
      choices: [],
    };
    collect(index, element, met, out, { depth: 0, level: 1, seen: new Set([element]) });
    const groups: [string, string[]][] = [
      ['Ability scores', out.abilities],
      ['Size', out.size],
      // The last base speed is the one a trait raises it to.
      ['Speed', out.speed.slice(-1)],
      ['Proficiencies', out.proficiencies],
      ['Languages', out.languages],
      ['Features', out.features],
      ['Spells', out.spells],
      ['Choices', out.choices],
    ];
    detail = {
      facts: facts(element),
      grants: groups
        .map(([label, items]) => ({ label, items: [...new Set(items.filter((item) => item.trim() !== ''))] }))
        .filter((group) => group.items.length > 0),
      markdown: auroraMarkdown(firstChild(element, 'description'), (ref) => index.get(ref)?.attributes.name),
    };
  }
  return detail;
}

/**
 * The starting equipment a class or background describes, as Markdown: the section under an "Equipment"
 * heading, or the lines naming it ("**Equipment:** A staff, …"). The text is shown, not turned into items.
 */
export function startingEquipmentText(markdown: string): string {
  const lines = markdown.split('\n');
  const heading = lines.findIndex((line) => /^#{1,6}\s+(starting\s+)?equipment\s*$/i.test(line.trim()));
  const after = heading === -1 ? [] : lines.slice(heading + 1);
  const end = after.findIndex((line) => /^#{1,6}\s/.test(line));
  const section = (end === -1 ? after : after.slice(0, end)).join('\n').trim();
  const named = lines
    .filter((line) => /\*\*(starting\s+)?equipment[:.]?\*\*/i.test(line))
    .map((line) =>
      line
        .replace(/^[>\s|*-]+(?=\*\*)/, '')
        .replace(/\s*\|\s*$/, '')
        .replace(/\*\*\s*\|\s*/, '** ')
        .trim(),
    );
  return section !== '' ? section : named.join('\n\n');
}
