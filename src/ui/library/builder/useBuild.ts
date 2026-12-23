import { useCallback, useMemo, useState } from 'react';
import {
  AURORA_ABILITIES,
  auroraRequirementsMet,
  auroraSetter,
  expandAuroraBuild,
  withAuroraHitPointRoll,
  withAuroraHitPointRolls,
  type AuroraAbility,
  type AuroraBuildInput,
} from '@/core/import/auroraBuilder';
import type { AuroraIndex } from '@/core/import/aurora';
import { AURORA_OPTIONS } from '@/core/import/auroraBuiltins';
import { auroraCharacter } from '@/core/import/auroraCharacter';
import { writeAuroraCharacter } from '@/core/import/auroraWriter';
import type { Creature } from '@/core/model';
import { parseXml } from '@/core/xml';
import type { AuroraElements } from '@/data/auroraBuilder';
import { buildLines, builderSteps, MAX_LEVEL } from './flow';
import type { RuleOption } from './StepRail';

/** What the builder edits: a new character, or the build of an existing one with its file and creature. */
export interface BuilderTarget {
  id: string | null;
  previous: string | null;
  existing: Creature | null;
  input: AuroraBuildInput;
  /** Character level when the dialog opened; levels above it are new. 0 for a new character. */
  startLevel: number;
}

const BUILTIN_RULE_OPTIONS: RuleOption[] = [
  { ...AURORA_OPTIONS.feats, short: 'A feat may be taken instead of an ability score improvement.' },
  { ...AURORA_OPTIONS.multiclassing, short: 'Levels may go to more than one class.' },
];
const BACKGROUND_KEY = 'L1/Background@1';

/** The build with hit points rolled for every level that has none, unless it takes the average. */
export function withRolledHitPoints(index: AuroraIndex, build: AuroraBuildInput): AuroraBuildInput {
  return AURORA_OPTIONS.averageHp.id in build.options
    ? build
    : withAuroraHitPointRolls(index, build, (sides) => 1 + Math.floor(Math.random() * sides));
}

/** Switches of the rules a build may use: the built-in ones, then those of the element files. */
function useRuleOptions(byType: AuroraElements['byType']): RuleOption[] {
  return useMemo(() => {
    const known = [...BUILTIN_RULE_OPTIONS.map((o) => o.id), AURORA_OPTIONS.averageHp.id];
    const fromFiles = (byType.get('Option') ?? [])
      .map((e) => ({ id: e.attributes.id ?? '', name: e.attributes.name ?? '', short: auroraSetter(e, 'short') }))
      .filter((o) => !known.includes(o.id));
    return [...BUILTIN_RULE_OPTIONS, ...fromFiles];
  }, [byType]);
}

/**
 * The build being edited, its changes and all that follows from it. It is expanded once per change of the build
 * itself; searching, filtering, the name and moving between steps never expand it.
 */
export function useBuild({ index, byType }: AuroraElements, target: BuilderTarget) {
  // A level-up starts with the next level in the class levelled last.
  const [initial] = useState<AuroraBuildInput>(() =>
    target.startLevel > 0 && target.input.classes.length < MAX_LEVEL
      ? { ...target.input, classes: [...target.input.classes, target.input.classes.at(-1) ?? ''] }
      : target.input,
  );
  const [build, setBuild] = useState(initial);
  const [name, setName] = useState(target.input.name);

  const expansion = useMemo(() => expandAuroraBuild(index, build, byType), [index, byType, build]);
  const previous = useMemo(() => (target.previous === null ? null : parseXml(target.previous)), [target.previous]);
  const preview = useMemo(
    () =>
      auroraCharacter(writeAuroraCharacter(index, { ...build, name }, expansion, previous), 'preview.dnd5e', index)
        .creature,
    [index, build, name, expansion, previous],
  );
  const steps = useMemo(
    () => builderSteps(index, build, expansion, target.startLevel),
    [index, build, expansion, target.startLevel],
  );
  const lines = useMemo(() => buildLines(index, build, expansion), [index, build, expansion]);
  const ruleOptions = useRuleOptions(byType);
  const background = build.choices[BACKGROUND_KEY]?.[0] ?? '';
  const startClass = build.classes[0] ?? '';
  const origins = useMemo(() => [startClass, background].filter((id) => id !== ''), [startClass, background]);
  const improvements = useMemo(
    () =>
      Object.fromEntries(
        AURORA_ABILITIES.map((a) => [
          a,
          expansion.ids.filter((id) => id === `ID_INTERNAL_ASI_${a.toUpperCase()}`).length,
        ]),
      ) as Record<AuroraAbility, number>,
    [expansion],
  );

  const met = useCallback((requirements: string) => auroraRequirementsMet(expansion, requirements), [expansion]);
  const update = useCallback(
    (change: (draft: AuroraBuildInput) => AuroraBuildInput) =>
      // Rolled hit points exist from the start, so the sheet beside shows what is saved.
      setBuild((current) => withRolledHitPoints(index, change(current))),
    [index],
  );
  const setOption = useCallback(
    (option: { id: string; name: string }, on: boolean) =>
      update((draft) => {
        const options = { ...draft.options };
        if (on) {
          options[option.id] = option.name;
        } else {
          delete options[option.id];
        }
        return { ...draft, options };
      }),
    [update],
  );
  const setAverageHp = useCallback((average: boolean) => setOption(AURORA_OPTIONS.averageHp, average), [setOption]);
  const setHpRoll = useCallback(
    (level: number, value: number) => update((draft) => withAuroraHitPointRoll(index, draft, level, value)),
    [index, update],
  );

  return {
    initial,
    build,
    name,
    setName,
    dirty: build !== initial || name !== target.input.name,
    nameMissing: name.trim() === '',
    classMissing: startClass === '',
    expansion,
    preview,
    steps,
    lines,
    ruleOptions,
    origins,
    improvements,
    met,
    update,
    setOption,
    setAverageHp,
    setHpRoll,
  };
}

export type Build = ReturnType<typeof useBuild>;
