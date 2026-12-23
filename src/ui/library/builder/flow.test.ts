import { describe, expect, it } from 'vitest';
import { expandAuroraBuild, newAuroraBuild, type AuroraBuildInput } from '@/core/import/auroraBuilder';
import { FIGHTER, fixtureElements, RANGER } from './fixtures/elements';
import {
  buildLines,
  builderProgress,
  builderSteps,
  classCounts,
  multiclassOptions,
  nextOpenChoice,
  nextStepId,
  withClassLevels,
  withStartingClass,
  type BuilderStep,
  type StepId,
} from './flow';

const { index, byType } = fixtureElements();
const RACE = 'L1/Race@1';
const SUBRACE = 'L1/Race@1#1/Subrace@1';
const BACKGROUND = 'L1/Background@1';
const ARCHETYPE = 'L1/Class@1#1/ID_T_ARCHETYPE/Ranger Archetype@1';
const STYLE = 'L1/Class@1#1/ID_T_FIGHTING_STYLE/Fighting Style@2';
const SKILLS = 'L1/Class@1#1/Skill Proficiency (Ranger)@1';
const SPELLS_2 = 'L1/Class@1#1/ID_T_SPELLCASTING/Spellcasting (Ranger)@2';
const SPELLS_3 = 'L1/Class@1#1/ID_T_SPELLCASTING/Spellcasting (Ranger)@3';

function ranger(level: number, choices: Record<string, string[]> = {}): AuroraBuildInput {
  return { ...newAuroraBuild('Thorn'), classes: Array<string>(level).fill(RANGER), choices };
}

function steps(input: AuroraBuildInput, startLevel = 0): BuilderStep[] {
  return builderSteps(index, input, expandAuroraBuild(index, input, byType), startLevel);
}

/** Group titles with the labels of their choices; open ones end in "*". */
function outline(step: BuilderStep | undefined): [string, string[]][] {
  return (step?.groups ?? []).map((g) => [g.title, g.choices.map((c) => `${c.label}${c.open ? '*' : ''}`)]);
}

function stepOf(list: BuilderStep[], id: StepId): BuilderStep | undefined {
  return list.find((s) => s.id === id);
}

const FULL = {
  [RACE]: ['ID_T_RACE_ELF'],
  [SUBRACE]: ['ID_T_SUB_WOOD'],
  [BACKGROUND]: ['ID_T_BACKGROUND_OUTLANDER'],
  [`${BACKGROUND}#1/Language (Outlander)@1`]: ['ID_T_LANGUAGE_DWARVISH'],
  [SKILLS]: ['ID_PROFICIENCY_SKILL_STEALTH', 'ID_PROFICIENCY_SKILL_SURVIVAL'],
  [STYLE]: ['ID_T_ARCHERY'],
  [ARCHETYPE]: ['ID_T_SWARMKEEPER'],
  [SPELLS_2]: ['ID_T_SPELL_HUNTERS_MARK', 'ID_T_SPELL_CURE_WOUNDS'],
  [SPELLS_3]: ['ID_T_SPELL_GOODBERRY'],
};

describe('builder flow', () => {
  it('sorts the choices of a new character into steps, grouped and named by level and origin', () => {
    const list = steps(ranger(3, { [RACE]: ['ID_T_RACE_ELF'], [BACKGROUND]: ['ID_T_BACKGROUND_OUTLANDER'] }));
    expect(list.map((s) => [s.id, s.open])).toEqual([
      ['race', 1],
      ['class', 0],
      ['abilities', 0],
      ['background', 1],
      ['features', 3],
      ['spells', 2],
      ['equipment', 0],
      ['review', 0],
    ]);
    expect(outline(stepOf(list, 'race'))).toEqual([['', ['Race', 'Elf: Subrace*']]]);
    expect(outline(stepOf(list, 'background'))).toEqual([
      ['Background', ['Background', 'Outlander: Language*']],
      ['Personality', ['Outlander: Personality Trait']],
      ['Details', ['Alignment']],
    ]);
    expect(outline(stepOf(list, 'features'))).toEqual([
      ['Level 1', ['Ranger 1: Skill Proficiency*']],
      ['Level 2', ['Ranger 2: Fighting Style*']],
      ['Level 3', ['Ranger 3: Ranger Archetype*']],
    ]);
    expect(outline(stepOf(list, 'spells'))).toEqual([
      ['Ranger', ['Ranger 2: Spellcasting*', 'Ranger 3: Spellcasting*']],
    ]);
    // 8 required choices and the class; race, class and background are made.
    expect(builderProgress(list)).toEqual({ done: 3, total: 10 });
  });

  it('puts spell choices of a race into the spell step and names a subclass before its choices', () => {
    const list = steps(ranger(3, { ...FULL, [SUBRACE]: ['ID_T_SUB_HIGH'] }));
    expect(outline(stepOf(list, 'spells'))[0]).toEqual(['High Elf', ['High Elf: Cantrip*']]);
    expect(outline(stepOf(list, 'features'))[2]).toEqual([
      'Level 3',
      ['Ranger 3: Ranger Archetype', 'Ranger 3 · Swarmkeeper: Swarm Appearance'],
    ]);
  });

  it('has no spell step without spellcasting and counts a missing class as open', () => {
    const list = steps({ ...newAuroraBuild(''), classes: [''] });
    expect(list.map((s) => s.id)).toEqual([
      'race',
      'class',
      'abilities',
      'background',
      'features',
      'equipment',
      'review',
    ]);
    expect(stepOf(list, 'class')?.open).toBe(1);
    expect(builderProgress(list)).toEqual({ done: 0, total: 3 });
  });

  it('gives a level-up its own step with only what the new levels open', () => {
    const levelFour = steps(ranger(4, FULL), 3);
    expect(levelFour.map((s) => s.id)).toEqual([
      'level',
      'race',
      'abilities',
      'background',
      'features',
      'spells',
      'equipment',
      'review',
    ]);
    expect(levelFour[0]?.label).toBe('Level 4');
    expect(outline(levelFour[0])).toEqual([['Level 4', ['Ranger 4: Improvement Option*']]]);
    expect(levelFour.filter((s) => s.open > 0).map((s) => s.id)).toEqual(['level']);
    expect(outline(stepOf(levelFour, 'features')).map(([title]) => title)).toEqual(['Level 1', 'Level 2', 'Level 3']);
    expect(steps(ranger(5, FULL), 3)[0]?.label).toBe('Levels 4–5');
    expect(steps(ranger(3, FULL), 3)[0]?.label).toBe('Level up');
    // The improvement's own choice belongs to the new level too.
    const improvement = 'L1/Class@1#1/ID_T_ASI/Improvement Option (Ranger 4)@4';
    const improved = steps(ranger(4, { ...FULL, [improvement]: ['ID_INTERNAL_CLASS_FEATURE_ASI_4_RANGER'] }), 3);
    expect(outline(improved[0])).toEqual([
      ['Level 4', ['Ranger 4: Improvement Option', 'Ranger 4: Ability Score Increase*']],
    ]);
  });

  it('sends Next to the next step that is open or unseen, and the unfolded choice to the next open one', () => {
    const list = steps(ranger(3, { [RACE]: ['ID_T_RACE_ELF'] }));
    expect(nextStepId(list, 'race', new Set(['race']))).toBe('class');
    const seen = new Set(list.map((s) => s.id));
    expect(nextStepId(list, 'race', seen)).toBe('background');
    expect(nextStepId(list, 'spells', seen)).toBe('review');
    expect(nextStepId(steps(ranger(3, FULL)), 'race', seen)).toBe('review');
    const features = stepOf(list, 'features')!;
    expect(nextOpenChoice(features, null)).toBe(SKILLS);
    expect(nextOpenChoice(features, SKILLS)).toBe(STYLE);
    // Round to the start; the choice itself is not its own successor.
    expect(nextOpenChoice(features, ARCHETYPE)).toBe(SKILLS);
    expect(nextOpenChoice(stepOf(steps(ranger(3, FULL)), 'features')!, STYLE)).toBeNull();
  });

  it('describes the character and counts and changes class levels', () => {
    const input = ranger(3, FULL);
    expect(buildLines(index, input, expandAuroraBuild(index, input, byType))).toEqual([
      'Wood Elf',
      'Ranger 3 (Swarmkeeper)',
      'Outlander',
    ]);
    const mixed = [RANGER, RANGER, FIGHTER, RANGER];
    expect(classCounts(mixed)).toEqual([
      [RANGER, 3],
      [FIGHTER, 1],
    ]);
    expect(withClassLevels(mixed, FIGHTER, 3, 0)).toEqual([...mixed, FIGHTER, FIGHTER]);
    expect(withClassLevels(mixed, RANGER, 1, 0)).toEqual([RANGER, FIGHTER]);
    // The starting level stays, and so do the levels a character had before its level-up.
    expect(withClassLevels(mixed, RANGER, 0, 0)).toEqual([RANGER, FIGHTER]);
    expect(withClassLevels(mixed, RANGER, 1, 3)).toEqual([RANGER, RANGER, FIGHTER]);
    expect(withClassLevels(Array<string>(20).fill(RANGER), FIGHTER, 1, 0)).toHaveLength(20);
    expect(withStartingClass(mixed, 'ID_T_CLASS_WIZARD')).toEqual([
      'ID_T_CLASS_WIZARD',
      'ID_T_CLASS_WIZARD',
      FIGHTER,
      'ID_T_CLASS_WIZARD',
    ]);
  });

  it('offers further classes by the multiclass rules and says why the others are out', () => {
    const options = (input: AuroraBuildInput) => {
      const result = multiclassOptions(byType, input, expandAuroraBuild(index, input, byType));
      return { options: result.options.map((o) => o.name), blocked: result.unavailable.map((o) => [o.name, o.reason]) };
    };
    const input = ranger(3, FULL);
    // Wisdom 10 + 1: the ranger does not meet its own requirement.
    expect(options(input)).toEqual({
      options: [],
      blocked: [
        ['Fighter', 'Ranger itself requires Dexterity 13 and Wisdom 13 to multiclass'],
        ['Wizard', 'Requires Intelligence 13'],
      ],
    });
    input.scores = { ...input.scores, wisdom: 13 };
    expect(options(input)).toEqual({ options: ['Fighter'], blocked: [['Wizard', 'Requires Intelligence 13']] });
    input.options = {};
    expect(options(input).blocked[0]).toEqual(['Fighter', 'Requires the Multiclassing option']);
  });
});
