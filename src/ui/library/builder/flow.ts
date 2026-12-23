import type { AuroraIndex } from '@/core/import/aurora';
import {
  auroraLevelUpClasses,
  auroraRequirementsMet,
  CLASS_KEY,
  PREPARED_KEY,
  type AuroraBlockedOption,
  type AuroraBuildInput,
  type AuroraChoice,
  type AuroraChoiceOption,
  type AuroraExpansion,
} from '@/core/import/auroraBuilder';
import { AURORA_OPTIONS } from '@/core/import/auroraBuiltins';
import { childElements, firstChild, textOf, type XmlElement } from '@/core/xml';

/**
 * The builder's guided flow: which step a choice of the expanded build belongs to, how the choices of a step
 * are grouped and named, what is still open and where Next goes. A level-up puts everything the new levels
 * open into its own first step; the other steps then hold only what the character had before.
 */

export type StepId =
  'level' | 'race' | 'class' | 'abilities' | 'background' | 'features' | 'spells' | 'equipment' | 'review';

export interface StepChoice {
  choice: AuroraChoice;
  /** Where it comes from and what it is, e.g. "Ranger 2: Fighting Style". */
  label: string;
  /** Required and not completely chosen. */
  open: boolean;
}

export interface ChoiceGroup {
  /** '' for a step with a single unnamed group. */
  title: string;
  choices: StepChoice[];
}

export interface BuilderStep {
  id: StepId;
  label: string;
  groups: ChoiceGroup[];
  /** Required things of the step still to do: open choices, a missing class. */
  open: number;
}

export const MAX_LEVEL = 20;
const RACE_KEY = 'L1/Race@1';
const BACKGROUND_KEY = 'L1/Background@1';
const DETAIL_KEYS = ['L1/Alignment@1', 'L1/Deity@1'];
const STEP_LABELS: Record<Exclude<StepId, 'level'>, string> = {
  race: 'Race',
  class: 'Class',
  abilities: 'Abilities',
  background: 'Background',
  features: 'Features',
  spells: 'Spells',
  equipment: 'Equipment',
  review: 'Review',
};

function stepOf(choice: AuroraChoice, startLevel: number): StepId {
  const prepared = choice.key.startsWith(PREPARED_KEY);
  let step: StepId = 'features';
  if (!prepared && startLevel > 0 && choice.characterLevel > startLevel) {
    step = 'level';
  } else if (prepared || choice.type === 'Spell') {
    step = 'spells';
  } else if (choice.key.startsWith(RACE_KEY)) {
    step = 'race';
  } else if (choice.key.startsWith(BACKGROUND_KEY) || DETAIL_KEYS.includes(choice.key)) {
    step = 'background';
  }
  return step;
}

/** "Skill Proficiency (Ranger)" → "Skill Proficiency" when the owner is named in front anyway. */
function withoutOwner(name: string, owners: string[]): string {
  const suffix = /^(.*\S)\s*\(([^()]+)\)$/.exec(name);
  const inner = suffix?.[2]?.toLowerCase().replace(/\s+\d+$/, '') ?? '';
  return suffix && owners.some((o) => o !== '' && o.toLowerCase() === inner) ? suffix[1]! : name;
}

function choiceLabel(index: AuroraIndex, input: AuroraBuildInput, choice: AuroraChoice): string {
  const className = index.get(choice.classId ?? '')?.attributes.name ?? '';
  const classLevel = input.classes.slice(0, choice.characterLevel).filter((id) => id === choice.classId).length;
  const owner = className === '' ? '' : `${className} ${classLevel}`;
  const origin = choice.origin !== '' && choice.origin !== className ? choice.origin : '';
  const prefix = [owner, origin].filter((part) => part !== '').join(' · ');
  const name = withoutOwner(choice.name, [className, choice.origin]);
  // Prepared spells belong to no level.
  return prefix === '' || choice.key.startsWith(PREPARED_KEY) ? choice.name : `${prefix}: ${name}`;
}

function groupTitle(step: StepId, choice: AuroraChoice): string {
  let title = '';
  if (step === 'level' || step === 'features') {
    title = `Level ${choice.characterLevel}`;
  } else if (step === 'spells') {
    title = choice.origin === '' ? 'Spells' : choice.origin;
  } else if (step === 'background') {
    title = DETAIL_KEYS.includes(choice.key) ? 'Details' : choice.type === 'List' ? 'Personality' : 'Background';
  }
  return title;
}

function grouped(step: StepId, choices: StepChoice[]): ChoiceGroup[] {
  // Features read level by level; the tree order holds inside a level.
  const ordered =
    step === 'level' || step === 'features'
      ? [...choices].sort((a, b) => a.choice.characterLevel - b.choice.characterLevel)
      : choices;
  const groups: ChoiceGroup[] = [];
  for (const entry of ordered) {
    const title = groupTitle(step, entry.choice);
    const group = groups.find((g) => g.title === title);
    if (group) {
      group.choices.push(entry);
    } else {
      groups.push({ title, choices: [entry] });
    }
  }
  return groups;
}

function levelLabel(startLevel: number, level: number): string {
  return level <= startLevel
    ? 'Level up'
    : level === startLevel + 1
      ? `Level ${level}`
      : `Levels ${startLevel + 1}–${level}`;
}

/**
 * The steps of the flow for the build. `startLevel` is the level of the character being levelled up (0 for
 * a new one). Choices without options stay out, like in Aurora.
 */
export function builderSteps(
  index: AuroraIndex,
  input: AuroraBuildInput,
  expansion: AuroraExpansion,
  startLevel: number,
): BuilderStep[] {
  const byStep = new Map<StepId, StepChoice[]>();
  for (const choice of expansion.choices) {
    if (choice.key !== CLASS_KEY && choice.options.length > 0) {
      const step = stepOf(choice, startLevel);
      const open = !choice.optional && choice.chosen.some((id) => id === '');
      byStep.set(step, [...(byStep.get(step) ?? []), { choice, label: choiceLabel(index, input, choice), open }]);
    }
  }
  const caster = expansion.spellcastings.length > 0 || byStep.has('spells');
  const ids: StepId[] = [
    ...(startLevel > 0 ? (['level', 'race'] as const) : (['race', 'class'] as const)),
    'abilities',
    'background',
    'features',
    ...(caster ? (['spells'] as const) : []),
    'equipment',
    'review',
  ];
  return ids.map((id) => {
    const choices = byStep.get(id) ?? [];
    const missingClass = id === 'class' && (input.classes[0] ?? '') === '';
    return {
      id,
      label: id === 'level' ? levelLabel(startLevel, input.classes.length) : STEP_LABELS[id],
      groups: grouped(id, choices),
      open: choices.filter((c) => c.open).length + (missingClass ? 1 : 0),
    };
  });
}

/** Required choices of the flow: how many there are (the class included) and how many are made. */
export function builderProgress(steps: BuilderStep[]): { done: number; total: number } {
  const choices = steps.flatMap((s) => s.groups.flatMap((g) => g.choices)).filter((c) => !c.choice.optional);
  const open = steps.reduce((sum, s) => sum + s.open, 0);
  // The class is no choice of a step; a level-up has it already.
  const total = choices.length + (steps.some((s) => s.id === 'class') ? 1 : 0);
  return { done: total - open, total };
}

/** Where Next goes: the next step with something open or not looked at yet, else the review. */
export function nextStepId(steps: BuilderStep[], current: StepId, visited: ReadonlySet<StepId>): StepId {
  const at = steps.findIndex((s) => s.id === current);
  const next = steps.slice(at + 1).find((s) => s.open > 0 || !visited.has(s.id));
  return next?.id ?? 'review';
}

/** Key of the open choice after `key` in the step, going round once; null when none is open. */
export function nextOpenChoice(step: BuilderStep, key: string | null): string | null {
  const choices = step.groups.flatMap((g) => g.choices);
  const at = choices.findIndex((c) => c.choice.key === key);
  const round = [...choices.slice(at + 1), ...choices.slice(0, Math.max(0, at))];
  return round.find((c) => c.open)?.choice.key ?? null;
}

/** Who the character is so far: race (the subrace when chosen), classes with levels, background. */
export function buildLines(index: AuroraIndex, input: AuroraBuildInput, expansion: AuroraExpansion): string[] {
  const chosen = (type: string) =>
    expansion.choices
      .filter((c) => c.type === type)
      .flatMap((c) => c.chosen.map((id) => index.get(id)?.attributes.name ?? ''))
      .filter((name) => name !== '');
  const archetypes = chosen('Archetype');
  const classes = classCounts(input.classes)
    .map(([id, count]) => `${index.get(id)?.attributes.name ?? 'Class'} ${count}`)
    .join(' / ');
  return [
    chosen('Sub Race')[0] ?? chosen('Race')[0] ?? '',
    classes === '' ? '' : `${classes}${archetypes.length > 0 ? ` (${archetypes.join(', ')})` : ''}`,
    chosen('Background')[0] ?? '',
  ].filter((line) => line !== '');
}

/** Class ids with their level counts, in the order the classes were started. */
export function classCounts(classes: string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const id of classes) {
    if (id !== '') {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return [...counts];
}

/**
 * The level list with `count` levels of `classId`: new levels go to the end, levels are taken from the end.
 * The first `locked` levels (those of the character before a level-up) and the starting level never go.
 */
export function withClassLevels(classes: string[], classId: string, count: number, locked: number): string[] {
  const result = [...classes];
  const has = () => result.filter((id) => id === classId).length;
  while (has() < count && result.length < MAX_LEVEL) {
    result.push(classId);
  }
  let last = result.lastIndexOf(classId);
  while (has() > count && last >= Math.max(1, locked)) {
    result.splice(last, 1);
    last = result.lastIndexOf(classId);
  }
  return result;
}

/** The level list with `classId` as the starting class instead of the one it began with. */
export function withStartingClass(classes: string[], classId: string): string[] {
  const start = classes[0] ?? '';
  return classes.length === 0 ? [classId] : classes.map((id) => (id === start ? classId : id));
}

/**
 * Classes a further class can be: those the multiclass rules allow, and the others with the reason. Without
 * the Multiclassing option, or when a class the character has fails its own requirement, none is allowed.
 */
export function multiclassOptions(
  byType: Map<string, XmlElement[]>,
  input: AuroraBuildInput,
  expansion: AuroraExpansion,
): { options: AuroraChoiceOption[]; unavailable: AuroraBlockedOption[] } {
  const own = new Set(input.classes);
  const allowed = new Set(auroraLevelUpClasses(byType, input, expansion).map((c) => c.attributes.id ?? ''));
  const prerequisite = (element: XmlElement) =>
    textOf(firstChild(firstChild(element, 'multiclass') ?? element, 'prerequisite')).trim();
  const meets = (element: XmlElement) =>
    childElements(element, 'multiclass').some((m) =>
      auroraRequirementsMet(expansion, textOf(firstChild(m, 'requirements'))),
    );
  const classes = byType.get('Class') ?? [];
  const failing = classes.find((c) => own.has(c.attributes.id ?? '') && !meets(c));
  const options: AuroraChoiceOption[] = [];
  const unavailable: AuroraBlockedOption[] = [];
  for (const element of classes) {
    const { id = '', name = '', source = '' } = element.attributes;
    if (!own.has(id) && allowed.has(id)) {
      options.push({ id, name, source });
    } else if (!own.has(id)) {
      const needs = prerequisite(element);
      const reason = !(AURORA_OPTIONS.multiclassing.id in input.options)
        ? `Requires the ${AURORA_OPTIONS.multiclassing.name} option`
        : meets(element) && failing
          ? `${failing.attributes.name} itself requires ${prerequisite(failing) || 'more'} to multiclass`
          : needs !== ''
            ? `Requires ${needs}`
            : 'Requirements not met';
      unavailable.push({ id, name, source, reason });
    }
  }
  const byName = (a: AuroraChoiceOption, b: AuroraChoiceOption) =>
    a.name.localeCompare(b.name) || a.source.localeCompare(b.source);
  return { options: options.sort(byName), unavailable: unavailable.sort(byName) };
}
