import { useCallback, useState } from 'react';
import { PREPARED_KEY, type AuroraChoice, type AuroraExpansion } from '@/core/import/auroraBuilder';
import type { AuroraElements } from '@/data/auroraBuilder';
import { scoreMethod } from './abilities';
import { AbilitiesStep } from './AbilitiesStep';
import { ChoiceList } from './ChoiceList';
import { ClassStep, LevelStep } from './ClassPanels';
import { EquipmentStep } from './EquipmentStep';
import type { StepId } from './flow';
import { ReviewStep } from './ReviewStep';
import type { Build } from './useBuild';
import type { StepFlow } from './useStepFlow';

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

interface StepBodyProps {
  elements: AuroraElements;
  startLevel: number;
  build: Build;
  flow: StepFlow;
  /** The pick of an open choice is the screen's one accent. */
  accent: boolean;
  onName: () => void;
}

/** Heading and content of the step shown. */
export function StepBody({ elements, startLevel, build: state, flow, accent, onName }: StepBodyProps) {
  const { build, expansion, preview, steps, met, update, nameMissing, classMissing } = state;
  const { step, activeKey, goTo, openAfter } = flow;
  // Kept here, so the method survives a look at another step.
  const [method, setMethod] = useState(() => scoreMethod(state.initial.scores));
  const choose = useCallback(
    (choice: AuroraChoice, chosen: string[]) => {
      update((draft) =>
        choice.key.startsWith(PREPARED_KEY)
          ? { ...draft, prepared: { ...draft.prepared, [choice.key.slice(PREPARED_KEY.length)]: chosen } }
          : { ...draft, choices: { ...draft.choices, [choice.key]: chosen } },
      );
      if (!chosen.includes('')) openAfter(choice.key);
    },
    [update, openAfter],
  );
  const setClasses = useCallback(
    (classes: string[]) => {
      update((draft) => ({ ...draft, classes }));
      openAfter(null);
    },
    [update, openAfter],
  );
  const handlers = { index: elements.index, met, onToggle: flow.toggle, onChoose: choose };
  const classPanel = {
    elements,
    build,
    expansion,
    hitPoints: preview.hitPoints.average,
    activeKey,
    met,
    onToggle: flow.toggle,
    onClasses: setClasses,
    onAverageHp: state.setAverageHp,
    onHpRoll: state.setHpRoll,
  };
  return (
    <div className="cb-main" key={step.id}>
      <div className="cb-step-head">
        <h3>{step.label}</h3>
        <p className="muted small">{INTROS[step.id]}</p>
      </div>
      {step.id === 'level' && (
        <LevelStep {...classPanel} startLevel={startLevel} groups={step.groups} accent={accent} onChoose={choose} />
      )}
      {step.id === 'class' && <ClassStep {...classPanel} />}
      {step.id === 'abilities' && (
        <AbilitiesStep
          method={method}
          onMethod={setMethod}
          scores={build.scores}
          final={preview.abilities}
          improvements={state.improvements}
          onChange={(scores) => update((draft) => ({ ...draft, scores }))}
        />
      )}
      {step.id === 'spells' && <SpellsOverview expansion={expansion} />}
      {CHOICE_STEPS.includes(step.id) && (
        <>
          <ChoiceList {...handlers} groups={step.groups} activeKey={activeKey} accent={accent} />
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
          origins={state.origins}
          met={met}
          onChange={(equipment) => update((draft) => ({ ...draft, equipment }))}
        />
      )}
      {step.id === 'review' && (
        <ReviewStep
          steps={steps}
          lines={state.lines}
          nameMissing={nameMissing}
          classMissing={classMissing}
          levelingUp={startLevel > 0}
          onGo={goTo}
          onName={onName}
        />
      )}
    </div>
  );
}
