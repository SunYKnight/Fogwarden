import { useId, useState } from 'react';
import { expandAuroraBuild, type AuroraBuildInput } from '@/core/import/auroraBuilder';
import { countOf } from '@/core/plural';
import { saveAuroraCharacter, type AuroraElements } from '@/data/auroraBuilder';
import { useAppStore } from '@/state/appStore';
import { useLibraryStore } from '@/state/libraryStore';
import { Button, confirmDialog, Dialog } from '../../kit';
import { builderProgress } from './flow';
import { StepBody } from './StepBody';
import { StepRail } from './StepRail';
import { SummaryPanel } from './SummaryPanel';
import { useBuild, withRolledHitPoints, type BuilderTarget } from './useBuild';
import { useStepFlow } from './useStepFlow';

/** Writes the character into the library, says so and closes; `busy` while it does. */
function useSaveCharacter({ index, byType }: AuroraElements, target: BuilderTarget, onClose: () => void) {
  const repository = useAppStore((s) => s.repository);
  const reportError = useAppStore((s) => s.reportError);
  const notify = useAppStore((s) => s.notify);
  const [busy, setBusy] = useState(false);
  const save = async (build: AuroraBuildInput, name: string) => {
    setBusy(true);
    try {
      // A build opened without rolls and saved unchanged gets them here.
      const final = { ...withRolledHitPoints(index, build), name: name.trim() };
      const creatureId = target.id ?? (await repository.newLibraryId('creature', final.name));
      const saved = await saveAuroraCharacter(
        repository,
        index,
        { input: final, expansion: expandAuroraBuild(index, final, byType) },
        { id: creatureId, previous: target.previous, existing: target.existing },
      );
      await useLibraryStore.getState().refresh('creature');
      notify(
        target.startLevel > 0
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

  return { busy, save };
}

/** The guided character builder: step rail, the active step with its pickers, and the summary of the sheet. */
export function Builder(props: { elements: AuroraElements; target: BuilderTarget; onClose: () => void }) {
  const { elements, target, onClose } = props;
  const levelingUp = target.startLevel > 0;
  const nameId = useId();
  const nextId = useId();
  const [fullBlock, setFullBlock] = useState(false);
  const state = useBuild(elements, target);
  const { build, name, steps, lines, preview, nameMissing, classMissing } = state;
  const flow = useStepFlow(steps, levelingUp, nextId);
  const { step, next, visited, goTo } = flow;
  const { busy, save } = useSaveCharacter(elements, target, onClose);

  const at = steps.indexOf(step);
  const progress = builderProgress(steps);
  const openCount = progress.total - progress.done;
  const active = step.groups.flatMap((g) => g.choices).find((c) => c.choice.key === flow.activeKey);
  // One accent per screen: the pick of an open choice, else the way on.
  const pickerAccent = active?.open === true || (step.id === 'class' && classMissing);

  // Esc or a stray click on the backdrop must not throw away a whole build.
  const close = async () => {
    const discard =
      !state.dirty ||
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
              onClick={() => void save(build, name)}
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
          ruleOptions={state.ruleOptions}
          enabled={build.options}
          onRuleOption={state.setOption}
        />
        <StepBody
          elements={elements}
          startLevel={target.startLevel}
          build={state}
          flow={flow}
          accent={pickerAccent}
          onName={() => document.getElementById(nameId)?.focus()}
        />
        <SummaryPanel
          preview={preview}
          nameId={nameId}
          name={name}
          onName={state.setName}
          lines={lines}
          fullBlock={fullBlock}
          onFullBlock={setFullBlock}
        />
      </div>
    </Dialog>
  );
}
