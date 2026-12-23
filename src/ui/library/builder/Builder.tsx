import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AURORA_ABILITIES,
  auroraRequirementsMet,
  auroraSetter,
  expandAuroraBuild,
  PREPARED_KEY,
  withAuroraHitPointRoll,
  withAuroraHitPointRolls,
  type AuroraAbility,
  type AuroraBuildInput,
  type AuroraChoice,
  type AuroraExpansion,
} from '@/core/import/auroraBuilder';
import { AURORA_OPTIONS } from '@/core/import/auroraBuiltins';
import { auroraCharacter } from '@/core/import/auroraCharacter';
import { writeAuroraCharacter } from '@/core/import/auroraWriter';
import type { Creature } from '@/core/model';
import { countOf } from '@/core/plural';
import { parseXml } from '@/core/xml';
import { saveAuroraCharacter, type AuroraElements } from '@/data/auroraBuilder';
import { useAppStore } from '@/state/appStore';
import { useLibraryStore } from '@/state/libraryStore';
import { Button, confirmDialog, Dialog } from '../../kit';
import { AbilitiesStep } from './AbilitiesStep';
import { ChoiceList } from './ChoiceList';
import { ClassStep, LevelStep } from './ClassPanels';
import { EquipmentStep } from './EquipmentStep';
import { buildLines, builderProgress, builderSteps, MAX_LEVEL, nextOpenChoice, nextStepId, type StepId } from './flow';
import { scoreMethod } from './abilities';
import { ReviewStep } from './ReviewStep';
import { StepRail, type RuleOption } from './StepRail';
import { SummaryPanel } from './SummaryPanel';

/** What the builder edits: a new character, or the build of an existing one with its file and creature. */
export interface BuilderTarget {
  id: string | null;
  previous: string | null;
  existing: Creature | null;
  input: AuroraBuildInput;
  /** Character level when the dialog opened; levels above it are new. 0 for a new character. */
  startLevel: number;
}

const INTROS: Record<StepId, string> = {
  level: 'Only what the new level opens. Everything chosen before is in the steps below.',
  race: 'The race gives traits, speed and ability bonuses; many go on with a subrace.',
  class: 'The class sets hit points, proficiencies and the features of each level.',
  abilities: 'Six scores before bonuses. The bonuses of race, feats and improvements are added for you.',
  background: 'Where the character comes from: skills, a feature and, if you like, personality.',
  features: 'What class, subclass and feats let you choose, level by level.',
  spells: 'Spells the character knows and, for casters that prepare, has ready today.',
  equipment: 'What the character carries. Equipped armor and weapons count for AC and attacks.',
  review: 'What is still open, then the character goes into My content.',
};
const CHOICE_STEPS: StepId[] = ['race', 'background', 'features', 'spells'];
const EVERY_STEP: StepId[] = ['level', 'race', 'class', 'abilities', 'background', 'features', 'spells', 'equipment'];
const BUILTIN_RULE_OPTIONS: RuleOption[] = [
  { ...AURORA_OPTIONS.feats, short: 'A feat may be taken instead of an ability score improvement.' },
  { ...AURORA_OPTIONS.multiclassing, short: 'Levels may go to more than one class.' },
];
const BACKGROUND_KEY = 'L1/Background@1';

/** Spells the build has so far per spellcasting, above the spell choices. */
function SpellsOverview({ expansion }: { expansion: AuroraExpansion }) {
  return (
    <>
      {expansion.spellcastings.map((casting) => {
        const names = (granted: boolean) =>
          [...new Set(casting.spells.filter((s) => s.granted === granted).map((s) => s.name))].join(', ');
        return (
          <p key={casting.name} className="cb-casting">
            <strong>{casting.name}</strong> <span className="muted small">{casting.ability}</span>
            <br />
            {names(false) !== '' && <span>Chosen: {names(false)}. </span>}
            {names(true) !== '' && <span>Always there: {names(true)}.</span>}
            {casting.spells.length === 0 && <span className="muted">No spells yet.</span>}
          </p>
        );
      })}
    </>
  );
}

/**
 * The guided character builder: step rail, the active step with its pickers, and the summary of the sheet.
 * The build is expanded once per change of the build itself; searching, filtering, the name and moving
 * between steps never expand it.
 */
export function Builder(props: { elements: AuroraElements; target: BuilderTarget; onClose: () => void }) {
  const { elements, target, onClose } = props;
  const { index, byType } = elements;
  const repository = useAppStore((s) => s.repository);
  const reportError = useAppStore((s) => s.reportError);
  const notify = useAppStore((s) => s.notify);
  const levelingUp = target.startLevel > 0;
  // A level-up starts with the next level in the class levelled last.
  const [initial] = useState<AuroraBuildInput>(() =>
    levelingUp && target.input.classes.length < MAX_LEVEL
      ? { ...target.input, classes: [...target.input.classes, target.input.classes.at(-1) ?? ''] }
      : target.input,
  );
  const [build, setBuild] = useState(initial);
  const [name, setName] = useState(target.input.name);
  const [stepId, setStepId] = useState<StepId>(levelingUp ? 'level' : 'race');
  // Next walks a new character through every step once; a level-up only stops where something is open.
  const [visited, setVisited] = useState<ReadonlySet<StepId>>(() => new Set(levelingUp ? EVERY_STEP : ['race']));
  // The unfolded choice: `key` itself, or with `after` the next open one behind it.
  const [focus, setFocus] = useState<{ after: boolean; key: string | null }>({ after: true, key: null });
  const [fullBlock, setFullBlock] = useState(false);
  // Kept here, so the method survives a look at another step.
  const [method, setMethod] = useState(() => scoreMethod(initial.scores));
  const [busy, setBusy] = useState(false);
  const nameId = useId();
  const nextId = useId();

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
  const ruleOptions = useMemo(() => {
    const known = [...BUILTIN_RULE_OPTIONS.map((o) => o.id), AURORA_OPTIONS.averageHp.id];
    const fromFiles = (byType.get('Option') ?? [])
      .map((e) => ({ id: e.attributes.id ?? '', name: e.attributes.name ?? '', short: auroraSetter(e, 'short') }))
      .filter((o) => !known.includes(o.id));
    return [...BUILTIN_RULE_OPTIONS, ...fromFiles];
  }, [byType]);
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

  const step = steps.find((s) => s.id === stepId) ?? steps[0]!;
  const at = steps.indexOf(step);
  const progress = builderProgress(steps);
  const openCount = progress.total - progress.done;
  const activeKey = focus.after ? (nextOpenChoice(step, focus.key) ?? focus.key) : focus.key;
  const active = step.groups.flatMap((g) => g.choices).find((c) => c.choice.key === activeKey);
  const classMissing = startClass === '';
  const nameMissing = name.trim() === '';
  // One accent per screen: the pick of an open choice, else the way on.
  const pickerAccent = active?.open === true || (step.id === 'class' && classMissing);
  const next = steps.find((s) => s.id === nextStepId(steps, step.id, visited)) ?? step;
  const dirty = build !== initial || name !== target.input.name;

  // With the last open choice of a step made, Enter goes on: the focus moves to Next.
  const before = useRef({ id: step.id, open: step.open });
  useEffect(() => {
    if (before.current.id === step.id && before.current.open > 0 && step.open === 0) {
      document.getElementById(nextId)?.focus();
    }
    before.current = { id: step.id, open: step.open };
  }, [step.id, step.open, nextId]);

  const met = useCallback((requirements: string) => auroraRequirementsMet(expansion, requirements), [expansion]);
  const update = useCallback(
    (change: (draft: AuroraBuildInput) => AuroraBuildInput) =>
      setBuild((current) => {
        const changed = change(current);
        // Rolled hit points exist from the start, so the sheet beside shows what is saved.
        return AURORA_OPTIONS.averageHp.id in changed.options
          ? changed
          : withAuroraHitPointRolls(index, changed, (sides) => 1 + Math.floor(Math.random() * sides));
      }),
    [index],
  );
  const choose = useCallback(
    (choice: AuroraChoice, chosen: string[]) => {
      update((draft) =>
        choice.key.startsWith(PREPARED_KEY)
          ? { ...draft, prepared: { ...draft.prepared, [choice.key.slice(PREPARED_KEY.length)]: chosen } }
          : { ...draft, choices: { ...draft.choices, [choice.key]: chosen } },
      );
      if (!chosen.includes('')) {
        setFocus({ after: true, key: choice.key });
      }
    },
    [update],
  );
  const toggle = useCallback(
    (key: string) => setFocus({ after: false, key: key === activeKey ? null : key }),
    [activeKey],
  );
  const goTo = useCallback((id: StepId, key: string | null = null) => {
    setStepId(id);
    setVisited((seen) => (seen.has(id) ? seen : new Set([...seen, id])));
    setFocus(key === null ? { after: true, key: null } : { after: false, key });
  }, []);
  const setClasses = useCallback(
    (classes: string[]) => {
      update((draft) => ({ ...draft, classes }));
      setFocus({ after: true, key: null });
    },
    [update],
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

  const save = async () => {
    setBusy(true);
    try {
      // A build opened without rolls and saved unchanged gets them here.
      const rolled =
        AURORA_OPTIONS.averageHp.id in build.options
          ? build
          : withAuroraHitPointRolls(index, build, (sides) => 1 + Math.floor(Math.random() * sides));
      const final = { ...rolled, name: name.trim() };
      const creatureId = target.id ?? (await repository.newLibraryId('creature', final.name));
      const saved = await saveAuroraCharacter(
        repository,
        index,
        { input: final, expansion: expandAuroraBuild(index, final, byType) },
        { id: creatureId, previous: target.previous, existing: target.existing },
      );
      await useLibraryStore.getState().refresh('creature');
      notify(
        levelingUp
          ? `${saved.name} is now level ${saved.level}`
          : `Created ${saved.name}, level ${saved.level}, in My content`,
      );
      onClose();
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  };

  // Esc or a stray click on the backdrop must not throw away a whole build.
  const close = async () => {
    const discard =
      !dirty ||
      (await confirmDialog({
        title: levelingUp ? 'Discard the level-up?' : 'Discard this character?',
        message: levelingUp ? 'The new levels and choices are not saved.' : 'The character is not created.',
        confirmLabel: 'Discard',
        danger: true,
      }));
    if (discard) {
      onClose();
    }
  };

  const handlers = { index, met, onToggle: toggle, onChoose: choose };
  const classPanel = {
    elements,
    build,
    expansion,
    hitPoints: preview.hitPoints.average,
    activeKey,
    met,
    onToggle: toggle,
    onClasses: setClasses,
    onAverageHp: setAverageHp,
    onHpRoll: setHpRoll,
  };
  return (
    <Dialog
      title={levelingUp ? `Level up ${target.input.name}` : 'New character from Aurora Builder'}
      onClose={() => void close()}
      width={1240}
      footer={
        <>
          <span className="muted small">
            {openCount > 0 ? `${countOf(openCount, 'choice')} open` : 'All choices made'}
          </span>
          <div className="spacer" />
          <Button label="Cancel" variant="ghost" onClick={() => void close()} />
          <Button icon="previous" label="Back" disabled={at === 0} onClick={() => goTo(steps[at - 1]!.id)} />
          {step.id === 'review' ? (
            <Button
              icon="check"
              label={levelingUp ? 'Save level-up' : 'Create character'}
              variant="primary"
              disabled={nameMissing || classMissing || busy}
              onClick={() => void save()}
            />
          ) : (
            <Button
              id={nextId}
              icon="next"
              label={`Next: ${next.label}`}
              variant={pickerAccent ? 'default' : 'primary'}
              onClick={() => goTo(next.id)}
            />
          )}
        </>
      }
    >
      <div className="cb">
        <StepRail
          steps={steps}
          current={step.id}
          visited={visited}
          progress={progress}
          onGo={goTo}
          ruleOptions={ruleOptions}
          enabled={build.options}
          onRuleOption={setOption}
        />
        <div className="cb-main" key={step.id}>
          <div className="cb-step-head">
            <h3>{step.label}</h3>
            <p className="muted small">{INTROS[step.id]}</p>
          </div>
          {step.id === 'level' && (
            <LevelStep
              {...classPanel}
              startLevel={target.startLevel}
              groups={step.groups}
              accent={pickerAccent}
              onChoose={choose}
            />
          )}
          {step.id === 'class' && <ClassStep {...classPanel} />}
          {step.id === 'abilities' && (
            <AbilitiesStep
              method={method}
              onMethod={setMethod}
              scores={build.scores}
              final={preview.abilities}
              improvements={improvements}
              onChange={(scores) => update((draft) => ({ ...draft, scores }))}
            />
          )}
          {step.id === 'spells' && <SpellsOverview expansion={expansion} />}
          {CHOICE_STEPS.includes(step.id) && (
            <>
              <ChoiceList {...handlers} groups={step.groups} activeKey={activeKey} accent={pickerAccent} />
              {step.groups.length === 0 && (
                <p className="muted">
                  {classMissing && step.id !== 'race' ? 'Choose a class first.' : 'Nothing to choose here so far.'}
                </p>
              )}
            </>
          )}
          {step.id === 'equipment' && (
            <EquipmentStep
              elements={elements}
              equipment={build.equipment}
              origins={origins}
              met={met}
              onChange={(equipment) => update((draft) => ({ ...draft, equipment }))}
            />
          )}
          {step.id === 'review' && (
            <ReviewStep
              steps={steps}
              lines={lines}
              nameMissing={nameMissing}
              classMissing={classMissing}
              levelingUp={levelingUp}
              onGo={goTo}
              onName={() => document.getElementById(nameId)?.focus()}
            />
          )}
        </div>
        <SummaryPanel
          preview={preview}
          nameId={nameId}
          name={name}
          onName={setName}
          lines={lines}
          fullBlock={fullBlock}
          onFullBlock={setFullBlock}
        />
      </div>
    </Dialog>
  );
}
