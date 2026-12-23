import { childElements, firstChild, textOf, type XmlElement, type XmlNode } from '../xml';
import type { AuroraIndex } from './aurora';

/**
 * Elements Aurora Builder keeps inside the app instead of the element files: ability score improvements,
 * sizes, alignments, the "Improvement Option" choices of each class (ability scores or a feat) and a class's
 * multiclass element. Their ids are Aurora's own, so characters written with them open in Aurora and its
 * characters read back.
 */

/** Aurora's character options, as written at the top of a character's elements. */
export const AURORA_OPTIONS = {
  averageHp: { id: 'ID_INTERNAL_OPTION_ALLOW_AVERAGE_HP', name: 'Average Hit Points' },
  feats: { id: 'ID_INTERNAL_OPTION_ALLOW_FEATS', name: 'Feats' },
  multiclassing: { id: 'ID_INTERNAL_OPTION_ALLOW_MULTICLASSING', name: 'Multiclassing' },
} as const;

const ABILITY_NAMES = ['Strength', 'Dexterity', 'Constitution', 'Intelligence', 'Wisdom', 'Charisma'];
const SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'];
const ALIGNMENTS = [
  'Lawful Good',
  'Neutral Good',
  'Chaotic Good',
  'Lawful Neutral',
  'Neutral',
  'Chaotic Neutral',
  'Lawful Evil',
  'Neutral Evil',
  'Chaotic Evil',
];
const IMPROVEMENT_OPTION = /^\s*Improvement Option\s*,\s*(.+?)\s*,\s*(\d+)\s*$/i;

function node(name: string, attributes: Record<string, string>, children: XmlNode[] = []): XmlElement {
  return { name, attributes, children };
}

function builtin(name: string, type: string, id: string, children: XmlNode[]): XmlElement {
  return node('element', { name, type, source: 'Internal', id }, [node('sheet', { display: 'false' }), ...children]);
}

/** "Blood Hunter" → "BLOOD_HUNTER", the way Aurora puts names into ids. */
function idPart(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
}

function addMissing(index: AuroraIndex, element: XmlElement): void {
  const id = element.attributes.id!;
  if (!index.has(id)) {
    index.set(id, element);
  }
}

/** The "Ability Score Improvement" and "Feat" choices behind Aurora's `Improvement Option,<Class>,<level>`. */
function improvementOptions(className: string, level: string): XmlElement[] {
  const supports = node('supports', {}, [`Improvement Option, ${className}, ${level}`]);
  const label = `${className.toUpperCase()} ${level}`;
  const asi = node('select', {
    type: 'Ability Score Improvement',
    name: `Ability Score Increase (${label})`,
    supports: 'Ability Score Improvement,Class',
    number: '2',
    level,
  });
  return [
    builtin(
      'Ability Score Improvement',
      'Class Feature',
      `ID_INTERNAL_CLASS_FEATURE_ASI_${level}_${idPart(className)}`,
      [
        supports,
        node('description', {}, [
          node('p', {}, [
            'Increase one ability score by 2, or two ability scores by 1. You can’t increase one above 20.',
          ]),
        ]),
        node('rules', {}, [asi]),
      ],
    ),
    builtin('Feat', 'Class Feature', `ID_INTERNAL_CLASS_FEATURE_FEAT_${level}_${idPart(className)}`, [
      supports,
      node('requirements', {}, ['ID_INTERNAL_OPTION_ALLOW_FEATS']),
      node('description', {}, [node('p', {}, ['Select a feat of your choice.'])]),
      node('rules', {}, [node('select', { type: 'Feat', name: `Feat (${label})`, level })]),
    ]),
  ];
}

/**
 * A class's multiclass element: the class's own rules and setters plus the multiclass rules; the class's rules
 * for a starting character carry `!<multiclass id>` requirements, so they drop out once it is chosen.
 */
function multiclassElement(classElement: XmlElement, multiclass: XmlElement): XmlElement {
  const id = multiclass.attributes.id!;
  const own = (name: string) => childElements(firstChild(classElement, name) ?? node(name, {}));
  const extra = (name: string) => childElements(firstChild(multiclass, name) ?? node(name, {}));
  const attributes = { name: classElement.attributes.name ?? '', type: 'Multiclass', source: 'Internal', id };
  // `class` names the owner, so lookups need no search through every element.
  return node('element', { ...attributes, class: classElement.attributes.id ?? '' }, [
    node('sheet', { display: 'false' }),
    ...childElements(multiclass, 'requirements'),
    ...childElements(classElement, 'spellcasting'),
    node('setters', {}, [...own('setters'), ...extra('setters')]),
    node('rules', {}, [...own('rules'), ...extra('rules')]),
  ]);
}

/** Supports of an element as a lower-case list. */
export function auroraSupports(element: XmlElement): string[] {
  return textOf(firstChild(element, 'supports'))
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s !== '');
}

/** The class element whose `<multiclass id>` is `multiclassId`. */
export function auroraMulticlassOwner(index: AuroraIndex, multiclassId: string): XmlElement | undefined {
  const owner = index.get(index.get(multiclassId)?.attributes.class ?? '');
  return (
    owner ??
    [...index.values()].find(
      (e) =>
        e.attributes.type === 'Class' && childElements(e, 'multiclass').some((m) => m.attributes.id === multiclassId),
    )
  );
}

/** Adds Aurora's built-in elements that `index` lacks; elements of the files with the same id win. */
export function addAuroraBuiltins(index: AuroraIndex): void {
  const elements = [...index.values()];
  for (const ability of ABILITY_NAMES) {
    addMissing(
      index,
      builtin(ability, 'Ability Score Improvement', `ID_INTERNAL_ASI_${ability.toUpperCase()}`, [
        node('supports', {}, ['Ability Score Improvement, Class']),
      ]),
    );
  }
  for (const size of SIZES) {
    addMissing(index, builtin(size, 'Size', `ID_SIZE_${size.toUpperCase()}`, []));
  }
  for (const alignment of ALIGNMENTS) {
    addMissing(index, builtin(alignment, 'Alignment', `ID_ALIGNMENT_${idPart(alignment)}`, []));
  }
  const supported = new Set(elements.map((e) => auroraSupports(e).join(',')));
  const improvements = elements.flatMap((e) =>
    childElements(firstChild(e, 'rules') ?? e, 'select').flatMap((s) => {
      const match = IMPROVEMENT_OPTION.exec(s.attributes.supports ?? '');
      return match ? [[match[1]!, match[2]!] as const] : [];
    }),
  );
  for (const [className, level] of improvements) {
    if (!supported.has(['improvement option', className.toLowerCase(), level].join(','))) {
      improvementOptions(className, level).forEach((e) => addMissing(index, e));
    }
  }
  for (const classElement of elements.filter((e) => e.attributes.type === 'Class')) {
    for (const multiclass of childElements(classElement, 'multiclass').filter((m) => m.attributes.id)) {
      addMissing(index, multiclassElement(classElement, multiclass));
    }
  }
}
