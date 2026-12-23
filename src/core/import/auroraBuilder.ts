import { childElements, firstChild, textOf, type XmlElement } from '../xml';
import type { AuroraIndex } from './aurora';
import { AURORA_OPTIONS, auroraMulticlassOwner, auroraSupports } from './auroraBuiltins';
import { auroraLevelClasses, auroraStats, evaluateCondition, type AuroraStats } from './auroraCharacter';

/**
 * Character creation and level-up from Aurora Builder's element files. A build is the starting values plus
 * one chosen element per `<select>` slot; expanding it walks the chosen race, class and background like
 * Aurora: `<grant>` rules add their element, `<select>` rules ask for a choice among the elements whose
 * `supports` match, both from the level they name on. The expanded tree is what a `.dnd5e` file holds, so
 * `auroraCharacter` computes the sheet of a built character the same way as of one made in Aurora.
 *
 * Choices are keyed by their place in the tree (`L1/Class@1/…/Fighting Style@2`), the way a character file
 * nests them, so a file read back gives the same keys and a level-up keeps every earlier choice.
 */

export const AURORA_ABILITIES = [
  'strength',
  'dexterity',
  'constitution',
  'intelligence',
  'wisdom',
  'charisma',
] as const;
export type AuroraAbility = (typeof AURORA_ABILITIES)[number];

/** An item of the character's equipment; `source` is the item as an existing file had it, details and all. */
export interface AuroraEquipment {
  id: string;
  name: string;
  quantity: number;
  equipped: boolean;
  source: XmlElement | null;
}

export interface AuroraBuildInput {
  name: string;
  /** Base scores before racial and other increases. */
  scores: Record<AuroraAbility, number>;
  /** Class element id per character level, level 1 first; the first is the starting class. */
  classes: string[];
  /** Chosen element ids per choice key, one per slot ('' for an open slot). */
  choices: Record<string, string[]>;
  /** Spells prepared today per spellcasting name, for casters that prepare. */
  prepared: Record<string, string[]>;
  /** Aurora character options in the build (average hit points, feats, multiclassing, …): id → name. */
  options: Record<string, string>;
  /** Rolled hit points per class element id, one per level of that class. */
  hpRolls: Record<string, number[]>;
  equipment: AuroraEquipment[];
}

export interface AuroraChoiceOption {
  id: string;
  name: string;
  source: string;
}

/** An element a choice would offer if the build allowed it. */
export interface AuroraBlockedOption extends AuroraChoiceOption {
  /** Why it cannot be chosen, e.g. "Requires Dexterity 13 or higher". */
  reason: string;
}

export interface AuroraChoice {
  key: string;
  /** Aurora's name of the choice, e.g. "Skill Proficiency (Ranger)". */
  name: string;
  type: string;
  /** How many elements to choose. */
  number: number;
  optional: boolean;
  /** The race, class, background, feat or feature the choice comes with. */
  origin: string;
  /** Character level from which the choice is open. */
  characterLevel: number;
  options: AuroraChoiceOption[];
  /** Elements of the choice the build rules out: requirements not met or already in the build. */
  unavailable: AuroraBlockedOption[];
  /** Class whose levels open the choice; null for race, background and other character-level choices. */
  classId: string | null;
  /** Chosen ids, `number` long ('' for open slots). */
  chosen: string[];
}

/** One element of the build tree as a character file writes it. */
export interface AuroraBuildNode {
  type: string;
  name: string;
  id: string;
  /** Chosen in a select (written as `registered`) rather than granted (`id`). */
  selected: boolean;
  requiredLevel: number;
  /** Slot of a select with several (1-based), 0 for a single one. */
  number: number;
  attributes: Record<string, string>;
  children: AuroraBuildNode[];
}

export interface AuroraSpell {
  id: string;
  name: string;
  level: number;
  /** Granted by a feature (always prepared) rather than chosen. */
  granted: boolean;
}

export interface AuroraSpellcasting {
  name: string;
  ability: string;
  /** Prepares spells each day (cleric, wizard) rather than knowing a fixed set. */
  prepare: boolean;
  /** Knows the whole class list and prepares from it (cleric, druid). */
  listKnown: boolean;
  classId: string | null;
  /** Spell lists by name and extra spell ids. */
  lists: string[];
  extend: string[];
  /** How the class adds to multiclass spell slots. */
  slots: 'full' | 'half' | 'third' | 'pact' | null;
  spells: AuroraSpell[];
}

export interface AuroraExpansion {
  tree: AuroraBuildNode[];
  choices: AuroraChoice[];
  spellcastings: AuroraSpellcasting[];
  /** Personality lines picked from the background's lists, by list name. */
  lists: Record<string, string[]>;
  stats: AuroraStats;
  /** Every element id of the tree, with repeats. */
  ids: string[];
}

const ORIGIN_TYPES = ['Race', 'Sub Race', 'Class', 'Multiclass', 'Archetype', 'Background', 'Feat'];
/** Types several books define again under the same name; a build holds one of each name. */
const BOOK_DUPLICATE_TYPES = ['Spell', 'Feat', 'Language', 'Proficiency'];
const SLOT_GRANTS: Record<string, AuroraSpellcasting['slots']> = {
  ID_INTERNAL_GRANT_MULTICLASS_SPELLCASTING_SLOTS_FULL: 'full',
  ID_INTERNAL_GRANT_MULTICLASS_SPELLCASTING_SLOTS_HALF: 'half',
  ID_INTERNAL_GRANT_MULTICLASS_SPELLCASTING_SLOTS_THIRD: 'third',
  ID_INTERNAL_GRANT_MULTICLASS_SPELLCASTING_SLOTS_SOLO: 'pact',
};
const SHORT_ABILITIES: Record<string, string> = {
  str: 'strength',
  dex: 'dexterity',
  con: 'constitution',
  int: 'intelligence',
  wis: 'wisdom',
  cha: 'charisma',
};
/** Prefix of the keys of the prepared-spell choices, which are not part of the tree. */
export const PREPARED_KEY = 'prepared/';
/** Key of the starting class choice; its value is the first entry of `classes`. */
export const CLASS_KEY = 'L1/Class@1';
const MAX_PASSES = 5;

function wholeNumber(text: string | undefined, fallback: number): number {
  const value = Number(text);
  return text !== undefined && text.trim() !== '' && Number.isInteger(value) ? value : fallback;
}

/** Text of an element's `<set name>` ('' without one). */
export function auroraSetter(element: XmlElement, name: string): string {
  return textOf(
    childElements(firstChild(element, 'setters') ?? element, 'set').find((s) => s.attributes.name === name),
  );
}

/** Sides of a class's hit die (8 without an `hd` setter). */
export function auroraHitDie(index: AuroraIndex, classId: string): number {
  return wholeNumber(auroraSetter(index.get(classId) ?? rule('', ''), 'hd').replace(/^d/i, ''), 8);
}

export function auroraSpellLevel(element: XmlElement): number {
  return wholeNumber(auroraSetter(element, 'level'), 0);
}

/** Highest spell slot level of a spellcasting at the current stats (1 before stats exist). */
export function auroraMaxSlotLevel(stats: AuroraStats | null, name: string): number {
  const lower = name.toLowerCase();
  const pact = stats ? stats.value(`${lower}:spellcasting:slot`) : 0;
  const levels = Array.from({ length: 9 }, (_, i) => i + 1).filter(
    (i) => stats !== null && stats.value(`${lower}:spellcasting:slots:${i}`) > 0,
  );
  return Math.max(1, pact, ...levels);
}

export function newAuroraBuild(name: string): AuroraBuildInput {
  return {
    name,
    scores: { strength: 15, dexterity: 14, constitution: 13, intelligence: 12, wisdom: 10, charisma: 8 },
    classes: [''],
    choices: {},
    prepared: {},
    options: Object.fromEntries(Object.values(AURORA_OPTIONS).map((o) => [o.id, o.name])),
    hpRolls: {},
    equipment: [],
  };
}

interface Context {
  key: string;
  classId: string | null;
  /** Class level (or character level outside a class) from which the element's rules are open. */
  level: number;
  origin: string;
  /** Ids on the way down, so an element granting itself stops. */
  path: Set<string>;
}

/** One walk over the build; `known` and `stats` come from the walk before (empty and null on the first). */
class Expander {
  readonly ids: string[] = [];
  readonly choices: AuroraChoice[] = [];
  readonly spellcastings = new Map<string, AuroraSpellcasting>();
  readonly lists: Record<string, string[]> = {};
  private readonly pendingSpells = new Map<string, AuroraSpell[]>();
  private readonly classLevels = new Map<string, number>();

  constructor(
    private readonly index: AuroraIndex,
    private readonly byType: Map<string, XmlElement[]>,
    private readonly input: AuroraBuildInput,
    private readonly known: Map<string, number>,
    private readonly stats: AuroraStats | null,
  ) {
    for (const id of input.classes) {
      this.classLevels.set(id, (this.classLevels.get(id) ?? 0) + 1);
    }
  }

  private classLevel(classId: string | null): number {
    return classId === null ? this.input.classes.length : (this.classLevels.get(classId) ?? 0);
  }

  /** Character level at which `classId` reaches `level`. */
  private characterLevel(classId: string | null, level: number): number {
    let count = 0;
    const at = this.input.classes.findIndex((id) => {
      count += id === classId ? 1 : 0;
      return count >= level;
    });
    return classId === null || at === -1 ? level : at + 1;
  }

  private statValue(name: string): number {
    const [head = '', tail, ...rest] = name.split(':');
    const full = fullStatName(name);
    let result = 0;
    if (name === 'level' || name === 'character') {
      result = this.input.classes.length;
    } else if (head === 'level' && tail !== undefined && rest.length === 0) {
      const classId = [...this.classLevels.keys()].find(
        (id) => this.index.get(id)?.attributes.name?.toLowerCase() === tail,
      );
      result = classId ? this.classLevel(classId) : 0;
    } else if (this.stats) {
      result = this.stats.value(full);
    } else if (full in this.input.scores) {
      result = this.input.scores[full as AuroraAbility];
    }
    return result;
  }

  /** Aurora requirements: element ids that must (not) be in the build, `[stat:min]` checks. */
  meets(expression: string): boolean {
    return evaluateCondition(expression, (atom) => {
      const check = /^\[(.+):(-?\d+)\]$/.exec(atom);
      return check
        ? this.statValue(check[1]!) >= Number(check[2])
        : (this.known.get(atom) ?? 0) > 0 || this.ids.includes(atom);
    });
  }

  private spellcastingOf(name: string): AuroraSpellcasting | undefined {
    return this.spellcastings.get(name.toLowerCase());
  }

  private addSpell(spellcasting: string, spell: AuroraSpell): void {
    const target = this.spellcastingOf(spellcasting);
    if (target) {
      target.spells.push(spell);
    } else {
      const key = spellcasting.toLowerCase();
      this.pendingSpells.set(key, [...(this.pendingSpells.get(key) ?? []), spell]);
    }
  }

  private register(element: XmlElement, ctx: Context): void {
    for (const casting of childElements(element, 'spellcasting')) {
      const name = casting.attributes.name ?? '';
      const lists = childElements(casting, 'list').map((l) => textOf(l));
      const extend = childElements(casting, 'extend').map((e) => textOf(e));
      const existing = this.spellcastingOf(name);
      if (casting.attributes.extend === 'true' || existing) {
        existing?.lists.push(...lists);
        existing?.extend.push(...extend);
      } else {
        const grants = childElements(firstChild(element, 'rules') ?? element, 'grant').map(
          (g) => g.attributes.id ?? '',
        );
        const slotGrant = grants.find((id) => SLOT_GRANTS[id]);
        const pact = grants.includes('ID_INTERNAL_GRANTS_PACT_MAGIC_FEATURE');
        const created: AuroraSpellcasting = {
          name,
          ability: casting.attributes.ability ?? '',
          prepare: casting.attributes.prepare === 'true',
          listKnown: childElements(casting, 'list').some((l) => l.attributes.known === 'true'),
          classId: ctx.classId,
          lists: lists.length > 0 ? lists : [name],
          extend,
          slots: pact ? 'pact' : slotGrant ? SLOT_GRANTS[slotGrant]! : null,
          spells: this.pendingSpells.get(name.toLowerCase()) ?? [],
        };
        this.spellcastings.set(name.toLowerCase(), created);
        this.pendingSpells.delete(name.toLowerCase());
      }
    }
  }

  visit(element: XmlElement, ctx: Context): AuroraBuildNode[] {
    this.register(element, ctx);
    const path = new Set([...ctx.path, element.attributes.id ?? '']);
    return childElements(firstChild(element, 'rules') ?? { name: 'rules', attributes: {}, children: [] }).flatMap(
      (rule) =>
        rule.name === 'grant'
          ? this.grant(rule, { ...ctx, path })
          : rule.name === 'select'
            ? this.select(rule, { ...ctx, path })
            : [],
    );
  }

  private childContext(element: XmlElement | undefined, ctx: Context, key: string, level: number): Context {
    const type = element?.attributes.type ?? '';
    const multiclass = type === 'Multiclass' ? auroraMulticlassOwner(this.index, element!.attributes.id ?? '') : null;
    const classId = type === 'Class' ? (element!.attributes.id ?? null) : (multiclass?.attributes.id ?? ctx.classId);
    return {
      key,
      classId,
      // A class's own levels count from its first.
      level: type === 'Class' || type === 'Multiclass' ? 1 : level,
      origin: ORIGIN_TYPES.includes(type) ? (element!.attributes.name ?? ctx.origin) : ctx.origin,
      path: ctx.path,
    };
  }

  private grant(rule: XmlElement, ctx: Context): AuroraBuildNode[] {
    const { id = '', type = '' } = rule.attributes;
    const level = wholeNumber(rule.attributes.level, 1);
    const element = this.index.get(id);
    const open =
      id !== '' &&
      level <= this.classLevel(ctx.classId) &&
      this.meets(rule.attributes.requirements ?? '') &&
      this.meets(textOf(firstChild(element ?? rule, 'requirements')));
    let nodes: AuroraBuildNode[] = [];
    if (open) {
      this.ids.push(id);
      if (type === 'Spell' && element && rule.attributes.spellcasting) {
        const spell = { id, name: element.attributes.name ?? id, level: auroraSpellLevel(element), granted: true };
        this.addSpell(rule.attributes.spellcasting, spell);
      }
      const inner = this.childContext(element, ctx, `${ctx.key}/${id}`, Math.max(level, ctx.level));
      nodes = [
        {
          type: type || (element?.attributes.type ?? ''),
          name: element?.attributes.name ?? rule.attributes.name ?? id,
          id,
          selected: false,
          requiredLevel: 0,
          number: 0,
          attributes: {},
          children: element && !ctx.path.has(id) ? this.visit(element, inner) : [],
        },
      ];
    }
    return nodes;
  }

  /** `$(spellcasting:list)` and `$(spellcasting:slots)` of spell selects as condition terms. */
  private supportsExpression(rule: XmlElement): string {
    const casting = this.spellcastingOf(rule.attributes.spellcasting ?? '');
    const lists = casting ? [...casting.lists, ...casting.extend] : [rule.attributes.spellcasting ?? ''];
    const slots = Array.from({ length: auroraMaxSlotLevel(this.stats, casting?.name ?? '') }, (_, i) => i + 1);
    return (rule.attributes.supports ?? '')
      .replace(/\$\(spellcasting:list\)/g, `(${lists.join('||')})`)
      .replace(/\$\(spellcasting:slots\)/g, `(${slots.join('||')})`);
  }

  private matches(element: XmlElement, expression: string): boolean {
    const supports = auroraSupports(element);
    const spell = element.attributes.type === 'Spell';
    const school = spell ? auroraSetter(element, 'school').toLowerCase() : '';
    return evaluateCondition(expression, (atom) => {
      const lower = atom.toLowerCase();
      return spell && /^\d+$/.test(atom)
        ? auroraSpellLevel(element) === Number(atom)
        : element.attributes.id === atom || supports.includes(lower) || school === lower;
    });
  }

  /** Why an element's requirements fail: its prerequisite text, else the unmet ids and checks by name. */
  private blockedReason(element: XmlElement): string {
    const prerequisite = textOf(firstChild(element, 'prerequisite')).trim();
    const unmet = requirementTerms(textOf(firstChild(element, 'requirements')))
      .filter((term) => !this.meets(term))
      .map((term) => describeRequirement(this.index, term));
    const needs = unmet.filter((t) => t !== null && !t.negated).map((t) => t!.text);
    const excludes = unmet.filter((t) => t !== null && t.negated).map((t) => t!.text);
    const described = [
      needs.length > 0 ? `Requires ${needs.join(', ')}` : '',
      excludes.length > 0 ? `Not with ${excludes.join(', ')}` : '',
    ].filter((part) => part !== '');
    return prerequisite !== ''
      ? `Requires ${prerequisite}`
      : unmet.length > 0 && !unmet.includes(null)
        ? described.join('; ')
        : 'Requirements not met';
  }

  /**
   * Elements a select offers: its type, matching supports and requirements, not in the build already; spells,
   * feats, languages and proficiencies also not as the same-named element of another book (the 2014 and 2024
   * Hunter's Mark). Features keep their ids apart: several are named "Ability Score Improvement". Those the
   * build rules out come back as `unavailable` with the reason.
   */
  private candidates(
    rule: XmlElement,
    own: string[],
  ): { options: AuroraChoiceOption[]; unavailable: AuroraBlockedOption[] } {
    const type = rule.attributes.type ?? '';
    const expression = this.supportsExpression(rule);
    const nameOf = (id: string) => {
      const element = this.index.get(id);
      const named = element && BOOK_DUPLICATE_TYPES.includes(element.attributes.type ?? '');
      return named ? `${element.attributes.type}|${element.attributes.name}` : id;
    };
    const taken = new Map<string, number>();
    for (const [id, n] of this.known) {
      taken.set(nameOf(id), (taken.get(nameOf(id)) ?? 0) + n);
    }
    for (const id of own) {
      taken.set(nameOf(id), (taken.get(nameOf(id)) ?? 0) - 1);
    }
    const options: AuroraChoiceOption[] = [];
    const unavailable: AuroraBlockedOption[] = [];
    for (const element of this.byType.get(type) ?? []) {
      const id = element.attributes.id ?? '';
      // A twin of an own pick under another id stays out; the pick itself stays in.
      const twin = own.some((o) => o !== id && o !== '' && nameOf(o) === nameOf(id));
      if (!twin && this.matches(element, expression)) {
        const repeatable =
          type === 'Ability Score Improvement' || auroraSetter(element, 'allow duplicate').toLowerCase() === 'true';
        const free = repeatable || (taken.get(nameOf(id)) ?? 0) <= 0;
        const option = { id, name: element.attributes.name ?? '', source: element.attributes.source ?? '' };
        if (free && this.meets(textOf(firstChild(element, 'requirements')))) {
          options.push(option);
        } else {
          unavailable.push({ ...option, reason: free ? this.blockedReason(element) : 'Already in the build' });
        }
      }
    }
    const byName = (a: AuroraChoiceOption, b: AuroraChoiceOption) =>
      a.name.localeCompare(b.name) || a.source.localeCompare(b.source);
    return { options: options.sort(byName), unavailable: unavailable.sort(byName) };
  }

  private listSelect(rule: XmlElement, ctx: Context, key: string, requiredLevel: number): void {
    const number = wholeNumber(rule.attributes.number, 1);
    const options = childElements(rule, 'item').map((item) => textOf(item));
    const chosen = Array.from({ length: number }, (_, i) => this.input.choices[key]?.[i] ?? '');
    this.choices.push({
      key,
      name: rule.attributes.name ?? '',
      type: 'List',
      number,
      optional: true,
      origin: ctx.origin,
      characterLevel: this.characterLevel(ctx.classId, Math.max(requiredLevel, ctx.level)),
      options: options.map((text) => ({ id: text, name: text, source: '' })),
      unavailable: [],
      classId: ctx.classId,
      chosen,
    });
    const filled = chosen.filter((c) => c !== '');
    if (filled.length > 0) {
      this.lists[rule.attributes.name ?? ''] = [...(this.lists[rule.attributes.name ?? ''] ?? []), ...filled];
    }
  }

  select(rule: XmlElement, ctx: Context, fixed?: string[]): AuroraBuildNode[] {
    const { name = '', type = '' } = rule.attributes;
    // Aurora numbers a choice by its own level only, however deep it sits.
    const requiredLevel = wholeNumber(rule.attributes.level, 1);
    const number = wholeNumber(rule.attributes.number, 1);
    const key = `${ctx.key}/${name}@${requiredLevel}`;
    let nodes: AuroraBuildNode[] = [];
    if (requiredLevel > this.classLevel(ctx.classId) || !this.meets(rule.attributes.requirements ?? '')) {
      nodes = [];
    } else if (type === 'List') {
      this.listSelect(rule, ctx, key, requiredLevel);
    } else {
      const stored = fixed ?? this.input.choices[key];
      const defaults = (rule.attributes.default ?? '').split(',').map((d) => d.trim());
      const chosen = Array.from({ length: number }, (_, i) => (stored ? (stored[i] ?? '') : (defaults[i] ?? '')));
      this.choices.push({
        key,
        name,
        type,
        number,
        optional: rule.attributes.optional === 'true',
        origin: ctx.origin,
        characterLevel: this.characterLevel(ctx.classId, Math.max(requiredLevel, ctx.level)),
        ...this.candidates(rule, chosen),
        classId: ctx.classId,
        chosen,
      });
      nodes = chosen.flatMap((id, i) => {
        const element = this.index.get(id);
        let picked: AuroraBuildNode[] = [];
        if (element) {
          this.ids.push(id);
          if (type === 'Spell' && rule.attributes.spellcasting) {
            const spell = { id, name: element.attributes.name ?? id, level: auroraSpellLevel(element), granted: false };
            this.addSpell(rule.attributes.spellcasting, spell);
          }
          const inner = this.childContext(element, ctx, `${key}#${i + 1}`, requiredLevel);
          picked = [
            {
              type,
              name,
              id,
              selected: true,
              requiredLevel,
              number: number > 1 ? i + 1 : 0,
              attributes: {},
              children: ctx.path.has(id) ? [] : this.visit(element, inner),
            },
          ];
        }
        return picked;
      });
    }
    return nodes;
  }

  /** Choices of the spells prepared today: from the spellbook, or the class list for casters knowing it all. */
  preparedChoices(): void {
    for (const casting of this.spellcastings.values()) {
      const count = this.stats ? this.stats.value(`${casting.name.toLowerCase()}:spellcasting:prepare`) : 0;
      if (casting.prepare && count > 0) {
        const granted = new Set(casting.spells.filter((s) => s.granted).map((s) => s.id));
        const maxLevel = auroraMaxSlotLevel(this.stats, casting.name);
        const lists = new Set(casting.lists.map((l) => l.toLowerCase()));
        const pool = casting.listKnown
          ? (this.byType.get('Spell') ?? [])
              .filter((s) => auroraSupports(s).some((t) => lists.has(t)) || casting.extend.includes(s.attributes.id!))
              .map((s) => ({ id: s.attributes.id ?? '', name: s.attributes.name ?? '', level: auroraSpellLevel(s) }))
          : casting.spells.filter((s) => !s.granted);
        const options = pool
          .filter((s) => s.level >= 1 && s.level <= maxLevel && !granted.has(s.id))
          .map((s) => ({ id: s.id, name: s.name, source: `level ${s.level}` }))
          .sort((a, b) => a.source.localeCompare(b.source) || a.name.localeCompare(b.name));
        const stored = this.input.prepared[casting.name] ?? [];
        this.choices.push({
          key: `${PREPARED_KEY}${casting.name}`,
          name: `Prepared spells (${casting.name})`,
          type: 'Spell',
          number: count,
          optional: true,
          origin: casting.name,
          characterLevel: 1,
          options,
          unavailable: [],
          classId: casting.classId,
          chosen: Array.from({ length: count }, (_, i) => stored[i] ?? ''),
        });
      }
    }
  }
}

function node(type: string, name: string, id: string, attributes: Record<string, string> = {}): AuroraBuildNode {
  return { type, name, id, selected: false, requiredLevel: 0, number: 0, attributes, children: [] };
}

function rule(type: string, name: string, extra: Record<string, string> = {}): XmlElement {
  return { name: 'select', attributes: { type, name, ...extra }, children: [] };
}

/** The tree of one walk: options, then one element per level with the race, class and background below level 1. */
function walk(expander: Expander, index: AuroraIndex, input: AuroraBuildInput): AuroraBuildNode[] {
  const options = Object.entries(input.options).map(([id, name]) => node('Option', name, id));
  const root: Context = { key: 'L1', classId: null, level: 1, origin: '', path: new Set() };
  const start = input.classes[0] ?? '';
  const firstLevel = node(
    'Level',
    '1',
    'ID_LEVEL_1',
    input.hpRolls[start] ? { rndhp: input.hpRolls[start].join(',') } : {},
  );
  firstLevel.children = [
    ...expander.select(rule('Race', 'Race'), root),
    ...expander.select(rule('Class', 'Class'), root, [start]),
    ...expander.select(rule('Background', 'Background'), root),
    ...expander.select(rule('Alignment', 'Alignment', { optional: 'true' }), root),
    ...expander.select(rule('Deity', 'Deity', { optional: 'true' }), root),
  ];
  const started = new Set([start]);
  const levels = input.classes.slice(1).map((classId, i) => {
    const level = i + 2;
    const multiclass = firstChild(index.get(classId) ?? rule('', ''), 'multiclass')?.attributes.id ?? '';
    const own = classId === start || multiclass === '';
    const starting = !own && !started.has(classId);
    started.add(classId);
    const attributes: Record<string, string> = own
      ? {}
      : {
          multiclass: 'true',
          ...(starting ? { starting: 'true' } : {}),
          ...(starting && input.hpRolls[classId] ? { rndhp: input.hpRolls[classId].join(',') } : {}),
          class: multiclass,
        };
    const levelNode = node('Level', String(level), `ID_LEVEL_${level}`, attributes);
    if (starting) {
      const context: Context = { key: `L${level}`, classId: null, level, origin: '', path: new Set() };
      const select = rule('Multiclass', `Multiclass (Level ${level})`, { level: String(level) });
      levelNode.children = expander.select(select, context, [multiclass]);
    }
    return levelNode;
  });
  return [...options, firstLevel, ...levels];
}

/** Elements by type, for the selects. */
export function auroraElementsByType(index: AuroraIndex): Map<string, XmlElement[]> {
  const byType = new Map<string, XmlElement[]>();
  for (const element of index.values()) {
    const type = element.attributes.type ?? '';
    byType.set(type, [...(byType.get(type) ?? []), element]);
  }
  return byType;
}

function counts(ids: string[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const id of ids) {
    result.set(id, (result.get(id) ?? 0) + 1);
  }
  return result;
}

/** Aurora's equipment location for an item by its `slot` setter. */
const LOCATIONS: Record<string, string> = { body: 'Armor', twohand: 'Two-Handed', onehand: 'Main Hand' };

/** `<build>` of a character file with the abilities, the tree and the equipment: what the stats read. */
export function auroraBuildElement(index: AuroraIndex, input: AuroraBuildInput, tree: AuroraBuildNode[]): XmlElement {
  const text = (name: string, value: string): XmlElement => ({ name, attributes: {}, children: [value] });
  const toXml = (n: AuroraBuildNode): XmlElement => ({
    name: 'element',
    attributes: {
      type: n.type,
      name: n.name,
      ...(n.selected ? { requiredLevel: String(n.requiredLevel) } : {}),
      ...(n.number > 0 ? { number: String(n.number) } : {}),
      ...(n.selected ? { registered: n.id } : { id: n.id }),
      ...n.attributes,
    },
    children: n.children.map(toXml),
  });
  const equipment = input.equipment.map((item): XmlElement => {
    const source = item.source ?? { name: 'item', attributes: { name: item.name, id: item.id }, children: [] };
    const keep = source.children.filter((c) => typeof c !== 'string' && !['equipped', 'quantity'].includes(c.name));
    const slot = auroraSetter(index.get(item.id) ?? source, 'slot').split(',')[0] ?? '';
    const known = source.children.find((c) => typeof c !== 'string' && c.name === 'equipped');
    const location =
      (typeof known === 'string' ? undefined : known?.attributes.location) ?? LOCATIONS[slot] ?? 'Equipped';
    return {
      ...source,
      children: [
        ...(item.quantity !== 1 ? [text('quantity', String(item.quantity))] : []),
        ...(item.equipped ? [{ ...text('equipped', 'true'), attributes: { location } }] : []),
        ...keep,
      ],
    };
  });
  return {
    name: 'build',
    attributes: {},
    children: [
      { name: 'abilities', attributes: {}, children: AURORA_ABILITIES.map((a) => text(a, String(input.scores[a]))) },
      { name: 'elements', attributes: { 'level-count': String(input.classes.length) }, children: tree.map(toXml) },
      { name: 'equipment', attributes: {}, children: equipment },
    ],
  };
}

/**
 * Expands the build. Requirements depend on the build itself (a feat needs Strength 13, a feature drops out
 * when another is granted), so it walks again with the ids and stats of the walk before until they settle.
 */
export function expandAuroraBuild(
  index: AuroraIndex,
  input: AuroraBuildInput,
  byType = auroraElementsByType(index),
): AuroraExpansion {
  let known = new Map<string, number>();
  let stats: AuroraStats | null = null;
  let expansion: AuroraExpansion | null = null;
  for (let pass = 0; pass < MAX_PASSES && expansion === null; pass++) {
    const expander = new Expander(index, byType, input, known, stats);
    const tree = walk(expander, index, input);
    const level = { name: 'level', attributes: {}, children: [String(input.classes.length)] };
    const root: XmlElement = {
      name: 'character',
      attributes: {},
      children: [
        { name: 'display-properties', attributes: {}, children: [level] },
        auroraBuildElement(index, input, tree),
      ],
    };
    const previous = stats;
    stats = auroraStats(root, index);
    const ids = counts([...expander.ids, ...tree.filter((n) => n.type === 'Option').map((n) => n.id)]);
    const settled = previous !== null && ids.size === known.size && [...ids].every(([id, n]) => known.get(id) === n);
    if (settled || pass === MAX_PASSES - 1) {
      expander.preparedChoices();
      expansion = {
        tree,
        choices: expander.choices,
        spellcastings: [...expander.spellcastings.values()],
        lists: expander.lists,
        stats,
        ids: [...ids].flatMap(([id, n]) => Array<string>(n).fill(id)),
      };
    }
    known = ids;
  }
  return expansion!;
}

/** `str:13` style requirement stats with the full ability name Aurora's stats use. */
function fullStatName(name: string): string {
  const [head = '', ...rest] = name.split(':');
  return [SHORT_ABILITIES[head] ?? head, ...rest].join(':');
}

/** The and-ed terms of a requirement; the whole expression when its top level is an alternative. */
function requirementTerms(expression: string): string[] {
  const terms: string[] = [];
  let depth = 0;
  let start = 0;
  let alternative = false;
  for (let i = 0; i < expression.length; i++) {
    const char = expression[i]!;
    depth += '(['.includes(char) ? 1 : ')]'.includes(char) ? -1 : 0;
    alternative ||= depth === 0 && char === '|';
    if (depth === 0 && char === ',') {
      terms.push(expression.slice(start, i));
      start = i + 1;
    }
  }
  terms.push(expression.slice(start));
  return (alternative ? [expression] : terms).map((t) => t.trim()).filter((t) => t !== '');
}

/** A requirement term in words: the element's name or "Dexterity 13"; null for anything nested. */
function describeRequirement(index: AuroraIndex, term: string): { text: string; negated: boolean } | null {
  const negated = term.startsWith('!');
  const atom = (negated ? term.slice(1) : term).trim();
  const check = /^\[(.+):(-?\d+)\]$/.exec(atom);
  const stat = check ? fullStatName(check[1]!).replace(/:/g, ' ') : '';
  const label = stat === 'character' ? 'level' : stat;
  const ability = AURORA_ABILITIES.some((a) => a === stat);
  const option = Object.values(AURORA_OPTIONS).find((o) => o.id === atom);
  const text = check
    ? `${ability ? label.charAt(0).toUpperCase() + label.slice(1) : label} ${check[2]}`
    : option
      ? `the ${option.name} option`
      : (index.get(atom)?.attributes.name ?? atom);
  return check || /^[^(),!|[\]]+$/.test(atom) ? { text, negated } : null;
}

/** Whether an Aurora requirement holds for the expanded build. */
export function auroraRequirementsMet(expansion: AuroraExpansion, expression: string): boolean {
  const ids = new Set(expansion.ids);
  return evaluateCondition(expression, (atom) => {
    const check = /^\[(.+):(-?\d+)\]$/.exec(atom);
    return check ? expansion.stats.value(fullStatName(check[1]!)) >= Number(check[2]) : ids.has(atom);
  });
}

/**
 * Classes the next level can go to: the character's own and, with the multiclassing option, those whose
 * multiclass requirements the character meets as long as its own classes' requirements hold too.
 */
export function auroraLevelUpClasses(
  byType: Map<string, XmlElement[]>,
  input: AuroraBuildInput,
  expansion: AuroraExpansion,
): XmlElement[] {
  const own = new Set(input.classes);
  const allowed = (element: XmlElement) =>
    childElements(element, 'multiclass').some((m) =>
      auroraRequirementsMet(expansion, textOf(firstChild(m, 'requirements'))),
    );
  const classes = byType.get('Class') ?? [];
  const multiclass =
    AURORA_OPTIONS.multiclassing.id in input.options &&
    classes.filter((c) => own.has(c.attributes.id ?? '')).every(allowed);
  return classes.filter((c) => own.has(c.attributes.id ?? '') || (multiclass && allowed(c)));
}

/** The build with 20 hit point rolls for each class that has none, rolled with `roll(sides)`. */
export function withAuroraHitPointRolls(
  index: AuroraIndex,
  input: AuroraBuildInput,
  roll: (sides: number) => number,
): AuroraBuildInput {
  const hpRolls = { ...input.hpRolls };
  for (const id of new Set(input.classes)) {
    const sides = auroraHitDie(index, id);
    hpRolls[id] ??= Array.from({ length: 20 }, () => roll(sides));
  }
  return { ...input, hpRolls };
}

/** One character level's hit points as the sheet counts them. */
export interface AuroraHitPointLevel {
  /** Character level, 1 first. */
  level: number;
  classId: string;
  classLevel: number;
  /** Sides of the class's hit die. */
  die: number;
  /** The starting level takes the full die, whatever is rolled. */
  fixed: boolean;
  /** Stored roll of the level; null without one (the average counts then). */
  roll: number | null;
  /** Hit points the level adds before Constitution: the full die, the average or the roll. */
  gain: number;
}

/** Hit points per character level before Constitution, the way `auroraCharacter` adds them up. */
export function auroraHitPointLevels(index: AuroraIndex, input: AuroraBuildInput): AuroraHitPointLevel[] {
  const average = AURORA_OPTIONS.averageHp.id in input.options;
  const taken = new Map<string, number>();
  return input.classes.map((classId, i) => {
    const classLevel = (taken.get(classId) ?? 0) + 1;
    taken.set(classId, classLevel);
    const die = auroraHitDie(index, classId);
    const stored = input.hpRolls[classId]?.[classLevel - 1];
    const roll = stored !== undefined && Number.isFinite(stored) ? stored : null;
    const gain = i === 0 ? die : average || roll === null ? die / 2 + 1 : roll;
    return { level: i + 1, classId, classLevel, die, fixed: i === 0, roll, gain };
  });
}

/**
 * The build with `value` as the hit point roll of character level `level`. Earlier levels of the class
 * without a roll get the average, which they counted with before.
 */
export function withAuroraHitPointRoll(
  index: AuroraIndex,
  input: AuroraBuildInput,
  level: number,
  value: number,
): AuroraBuildInput {
  const classId = input.classes[level - 1] ?? '';
  const classLevel = input.classes.slice(0, level).filter((id) => id === classId).length;
  const die = auroraHitDie(index, classId);
  const stored = input.hpRolls[classId] ?? [];
  const rolls = Array.from({ length: Math.max(stored.length, classLevel) }, (_, i) => stored[i] ?? die / 2 + 1);
  rolls[classLevel - 1] = Math.max(1, Math.min(die, Math.round(value)));
  return classId === '' ? input : { ...input, hpRolls: { ...input.hpRolls, [classId]: rolls } };
}

/** Choices still open, for the level-up and new-character checks. */
export function openAuroraChoices(expansion: AuroraExpansion): AuroraChoice[] {
  return expansion.choices.filter(
    (c) => !c.optional && c.options.length > 0 && c.chosen.some((id) => id === '') && c.key !== CLASS_KEY,
  );
}

/** The build of an existing character file: its choices by key, scores, classes, options and equipment. */
export function auroraBuildFromCharacter(root: XmlElement, index: AuroraIndex): AuroraBuildInput {
  const display = firstChild(root, 'display-properties') ?? root;
  const build = firstChild(root, 'build') ?? root;
  const tree = firstChild(build, 'elements') ?? build;
  const level = Math.max(1, wholeNumber(textOf(firstChild(display, 'level')), 1));
  const choices: Record<string, string[]> = {};
  const read = (parent: XmlElement, key: string): void => {
    for (const element of childElements(parent, 'element')) {
      const { type = '', name = '', id = '', registered } = element.attributes;
      if (type === 'Level') {
        read(element, `L${name}`);
      } else if (registered !== undefined) {
        const selectKey = `${key}/${name}@${wholeNumber(element.attributes.requiredLevel, 1)}`;
        const slot = Math.max(1, wholeNumber(element.attributes.number, 1));
        const slots = choices[selectKey] ?? [];
        slots[slot - 1] = registered;
        choices[selectKey] = Array.from(slots, (s) => s ?? '');
        read(element, `${selectKey}#${slot}`);
      } else {
        read(element, `${key}/${id}`);
      }
    }
  };
  read(tree, '');
  const classes = auroraLevelClasses(root, index, level);
  const levels = childElements(tree, 'element').filter((e) => e.attributes.type === 'Level');
  const hpRolls: Record<string, number[]> = {};
  levels.forEach((element, i) => {
    const rolls = element.attributes.rndhp;
    if (rolls !== undefined && classes[i]) {
      hpRolls[classes[i]] = rolls.split(',').map((r) => wholeNumber(r, 1));
    }
  });
  const prepared: Record<string, string[]> = {};
  for (const casting of childElements(firstChild(build, 'magic') ?? build, 'spellcasting')) {
    prepared[casting.attributes.name ?? ''] = childElements(firstChild(casting, 'spells') ?? casting, 'spell')
      .filter((s) => s.attributes.prepared === 'true' && s.attributes['always-prepared'] !== 'true')
      .map((s) => s.attributes.id ?? '');
  }
  const scores = firstChild(build, 'abilities') ?? build;
  return {
    name: textOf(firstChild(display, 'name')),
    scores: Object.fromEntries(
      AURORA_ABILITIES.map((a) => [a, wholeNumber(textOf(firstChild(scores, a)), 10)]),
    ) as AuroraBuildInput['scores'],
    classes,
    choices,
    prepared,
    options: Object.fromEntries(
      childElements(tree, 'element')
        .filter((e) => e.attributes.type === 'Option' && e.attributes.id)
        .map((e) => [e.attributes.id!, e.attributes.name ?? index.get(e.attributes.id!)?.attributes.name ?? '']),
    ),
    hpRolls,
    equipment: childElements(firstChild(build, 'equipment') ?? build, 'item').map((item) => ({
      id: item.attributes.id ?? '',
      name: item.attributes.name ?? index.get(item.attributes.id ?? '')?.attributes.name ?? 'Item',
      quantity: Math.max(1, wholeNumber(textOf(firstChild(item, 'quantity')), 1)),
      equipped: childElements(item, 'equipped').some((e) => textOf(e) === 'true'),
      source: item,
    })),
  };
}
