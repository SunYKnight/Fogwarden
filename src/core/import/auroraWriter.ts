import { childElements, firstChild, serializeXml, textOf, type XmlElement, type XmlNode } from '../xml';
import { internalSupports, type AuroraIndex } from './aurora';
import {
  auroraBuildElement,
  auroraMaxSlotLevel,
  type AuroraBuildInput,
  type AuroraExpansion,
  type AuroraSpellcasting,
} from './auroraBuilder';
import type { AuroraStats } from './auroraCharacter';

/**
 * Writes a built character as an Aurora Builder character file (`.dnd5e`). Aurora stores what it computed for
 * its sheet next to the build (attacks, spellcasting with slots, DC and attack bonus); this computes those the
 * same way. An existing file keeps everything the build does not cover: portrait, texts, coins, notes.
 */

/** Spell slots per level for a multiclass spellcaster level 1 to 20 (Player's Handbook). */
const MULTICLASS_SLOTS = [
  [2],
  [3],
  [4, 2],
  [4, 3],
  [4, 3, 2],
  [4, 3, 3],
  [4, 3, 3, 1],
  [4, 3, 3, 2],
  [4, 3, 3, 3, 1],
  [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1],
  [4, 3, 3, 3, 2, 1],
  [4, 3, 3, 3, 2, 1, 1],
  [4, 3, 3, 3, 2, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 2, 1, 1],
];
/** Where the background's personality lists go in the character's texts. */
const LIST_TEXTS: Record<string, string> = {
  'personality trait': 'background-traits',
  ideal: 'background-ideals',
  bond: 'background-bonds',
  flaw: 'background-flaws',
};

function element(name: string, attributes: Record<string, string> = {}, children: XmlNode[] = []): XmlElement {
  return { name, attributes, children };
}

function setterOf(item: XmlElement, name: string): XmlElement | undefined {
  return childElements(firstChild(item, 'setters') ?? item, 'set').find((s) => s.attributes.name === name);
}

function signed(n: number): string {
  return n >= 0 ? `+${n}` : String(n);
}

/** Replaces (or appends) the child `name` of `parent`. */
function put(parent: XmlElement, child: XmlElement): void {
  const at = parent.children.findIndex((c) => typeof c !== 'string' && c.name === child.name);
  if (at === -1) {
    parent.children.push(child);
  } else {
    parent.children[at] = child;
  }
}

function child(parent: XmlElement, name: string): XmlElement {
  const found = firstChild(parent, name);
  const result = found ?? element(name);
  if (!found) {
    parent.children.push(result);
  }
  return result;
}

/** An attack per equipped weapon, with Aurora's to-hit and damage numbers. */
function weaponAttacks(index: AuroraIndex, input: AuroraBuildInput, ids: Set<string>, stats: AuroraStats) {
  return input.equipment.flatMap((item) => {
    const weapon = index.get(item.id);
    const damage = weapon && setterOf(weapon, 'damage');
    let attacks: XmlElement[] = [];
    if (item.equipped && weapon && damage) {
      const categories = internalSupports(weapon, 'ID_INTERNAL_WEAPON_CATEGORY_');
      const properties = internalSupports(weapon, 'ID_INTERNAL_WEAPON_PROPERTY_');
      const ranged = categories.some((c) => c.endsWith('ranged'));
      const strength = stats.value('strength:modifier');
      const dexterity = stats.value('dexterity:modifier');
      const finesse = properties.includes('finesse');
      const modifier = ranged ? dexterity : finesse ? Math.max(strength, dexterity) : strength;
      const group = categories[0]?.split(' ')[0]?.toUpperCase();
      const proficient =
        ids.has(textOf(setterOf(weapon, 'proficiency'))) ||
        (group !== undefined && ids.has(`ID_PROFICIENCY_WEAPON_PROFICIENCY_${group}_WEAPONS`));
      const toHit =
        modifier + (proficient ? stats.proficiency : 0) + stats.sum(ranged ? 'ranged:attack' : 'melee:attack');
      const bonus = modifier + stats.sum(ranged ? 'ranged:damage' : 'melee:damage');
      const dice = textOf(damage);
      const range = textOf(setterOf(weapon, 'range')) || (properties.includes('reach') ? '10 ft.' : '5 ft.');
      const words = properties.map((p) => p.replace(/\b[a-z]/g, (c) => c.toUpperCase()));
      attacks = [
        element(
          'attack',
          {
            identifier: item.source?.attributes.identifier ?? '',
            name: item.name,
            range,
            attack: `${signed(toHit)} vs AC`,
            damage: `${dice}${bonus === 0 ? '' : signed(bonus)} ${damage.attributes.type ?? ''}`.trim(),
            displayed: 'true',
            ability: ranged || (finesse && dexterity > strength) ? 'Dexterity' : 'Strength',
          },
          [element('description', {}, [words.join(', ')])],
        ),
      ];
    }
    return attacks;
  });
}

/** Multiclass spell slots when two or more classes cast with slots; null when each class keeps its own. */
function sharedSlots(castings: AuroraSpellcasting[], input: AuroraBuildInput): number[] | null {
  const levelOf = (id: string | null) => input.classes.filter((c) => c === id).length;
  const slotted = castings.filter((c) => c.slots !== null && c.slots !== 'pact');
  const level = slotted.reduce((sum, c) => {
    const divisor = { full: 1, half: 2, third: 3 }[c.slots as 'full' | 'half' | 'third'];
    return sum + Math.floor(levelOf(c.classId) / divisor);
  }, 0);
  return new Set(slotted.map((c) => c.classId)).size >= 2 && level > 0
    ? MULTICLASS_SLOTS[Math.min(20, level) - 1]!
    : null;
}

function spellElement(id: string, name: string, level: number, marks: string[]): XmlElement {
  return element('spell', { name, level: String(level), id, ...Object.fromEntries(marks.map((m) => [m, 'true'])) });
}

/** Aurora's `<magic>`: per spellcasting its ability, DC, attack bonus, slots, cantrips and marked spells. */
function magic(index: AuroraIndex, input: AuroraBuildInput, expansion: AuroraExpansion): XmlElement {
  const { stats } = expansion;
  const castings = expansion.spellcastings.filter((c) => c.name !== '' && c.ability !== '');
  const shared = sharedSlots(castings, input);
  let sharedUsed = false;
  return element(
    'magic',
    {},
    castings.map((casting) => {
      const lower = casting.name.toLowerCase();
      const modifier = stats.value(`${casting.ability.toLowerCase()}:modifier`);
      const dc =
        8 + stats.proficiency + modifier + stats.sum('spellcasting:dc') + stats.sum(`${lower}:spellcasting:dc`);
      const attack =
        stats.proficiency + modifier + stats.sum('spellcasting:attack') + stats.sum(`${lower}:spellcasting:attack`);
      let slots = Array.from({ length: 9 }, (_, i) => stats.value(`${lower}:spellcasting:slots:${i + 1}`));
      if (casting.slots === 'pact') {
        const level = auroraMaxSlotLevel(stats, casting.name);
        slots = slots.map((_, i) => (i + 1 === level ? stats.value(`${lower}:spellcasting:slots:count`) : 0));
      } else if (shared && casting.slots !== null) {
        slots = slots.map((_, i) => (sharedUsed ? 0 : (shared[i] ?? 0)));
        sharedUsed = true;
      }
      const prepared = new Set(input.prepared[casting.name] ?? []);
      const spells = [...new Map(casting.spells.map((s) => [s.id, s])).values()];
      const marks = (granted: boolean, id: string) =>
        granted
          ? ['prepared', 'always-prepared', 'known']
          : casting.prepare
            ? prepared.has(id)
              ? ['prepared']
              : []
            : ['known'];
      const fromList = [...prepared]
        .filter((id) => !spells.some((s) => s.id === id))
        .map((id) => index.get(id))
        .filter((s): s is XmlElement => s !== undefined)
        .map((s) => {
          const level = Number(textOf(setterOf(s, 'level'))) || 1;
          return spellElement(s.attributes.id ?? '', s.attributes.name ?? '', level, ['prepared']);
        });
      return element(
        'spellcasting',
        { name: casting.name, ability: casting.ability, attack: String(attack), dc: String(dc) },
        [
          element('slots', Object.fromEntries(slots.map((n, i) => [`s${i + 1}`, String(Math.max(0, n))]))),
          element(
            'cantrips',
            {},
            spells.filter((s) => s.level === 0).map((s) => spellElement(s.id, s.name, 0, [])),
          ),
          element('spells', {}, [
            ...spells
              .filter((s) => s.level > 0)
              .map((s) => spellElement(s.id, s.name, s.level, marks(s.granted, s.id))),
            ...fromList,
          ]),
        ],
      );
    }),
  );
}

function chosenName(index: AuroraIndex, expansion: AuroraExpansion, type: string): string {
  const found = expansion.choices.find((c) => c.type === type && c.chosen[0]);
  return index.get(found?.chosen[0] ?? '')?.attributes.name ?? '';
}

/** "Ranger", or "Fighter (3) / Rogue (3)" for a multiclass character. */
function classText(index: AuroraIndex, classes: string[]): string {
  const levels = new Map<string, number>();
  for (const id of classes) {
    levels.set(id, (levels.get(id) ?? 0) + 1);
  }
  const names = [...levels].map(([id, n]) => [index.get(id)?.attributes.name ?? '', n] as const);
  return names.length === 1 ? names[0]![0] : names.map(([name, n]) => `${name} (${n})`).join(' / ');
}

/** Every element id of the tree, as Aurora's `<sum>` lists them. */
function sum(build: XmlElement): XmlElement {
  const all: XmlElement[] = [];
  const walk = (parent: XmlElement) => {
    for (const e of childElements(parent, 'element')) {
      const id = e.attributes.id ?? e.attributes.registered ?? '';
      if (id !== '') {
        all.push(element('element', { type: e.attributes.type ?? '', id }));
      }
      walk(e);
    }
  };
  walk(firstChild(build, 'elements') ?? build);
  return element('sum', { 'element-count': String(all.length) }, all);
}

/**
 * The character file of the build. `previous` is the file it was read from: its other parts stay, and its
 * attacks that are no equipped weapon of the build (spell attacks, custom ones) too.
 */
export function writeAuroraCharacter(
  index: AuroraIndex,
  input: AuroraBuildInput,
  expansion: AuroraExpansion,
  previous: XmlElement | null,
): string {
  const root: XmlElement = previous
    ? structuredClone(previous)
    : element('character', { version: '1.0.3', preview: 'false' });
  const ids = new Set(expansion.ids);
  const display = child(root, 'display-properties');
  const archetypes = expansion.choices
    .filter((c) => c.type === 'Archetype')
    .flatMap((c) => c.chosen.map((id) => index.get(id)?.attributes.name ?? ''))
    .filter((n) => n !== '');
  const shown: [string, string][] = [
    ['name', input.name],
    ['race', chosenName(index, expansion, 'Race')],
    ['class', classText(index, input.classes)],
    ['archetype', archetypes.join(' / ')],
    ['background', chosenName(index, expansion, 'Background')],
    ['level', String(input.classes.length)],
  ];
  for (const [name, value] of shown) {
    put(display, element(name, {}, [value]));
  }
  const build = child(root, 'build');
  const fresh = auroraBuildElement(index, input, expansion.tree);
  for (const part of childElements(fresh)) {
    put(build, part);
  }
  // Coins and storages of the earlier file stay; the items are the build's.
  const before = previous && firstChild(firstChild(previous, 'build') ?? previous, 'equipment');
  const equipment = firstChild(build, 'equipment')!;
  equipment.children.push(...childElements(before ?? element('equipment')).filter((c) => c.name !== 'item'));
  const textInput = child(build, 'input');
  put(textInput, element('name', {}, [input.name]));
  const attacks = child(textInput, 'attacks');
  const generated = weaponAttacks(index, input, ids, expansion.stats);
  const replaced = new Set(generated.flatMap((a) => [a.attributes.identifier, a.attributes.name]).filter(Boolean));
  attacks.children = [
    ...childElements(attacks).filter(
      (a) => a.name !== 'attack' || !(replaced.has(a.attributes.identifier) || replaced.has(a.attributes.name)),
    ),
    ...generated,
  ];
  for (const [list, lines] of Object.entries(expansion.lists)) {
    const target = LIST_TEXTS[list.toLowerCase()];
    if (target) {
      put(textInput, element(target, {}, [lines.join('\n')]));
    }
  }
  put(build, magic(index, input, expansion));
  put(build, sum(build));
  return serializeXml(root);
}
