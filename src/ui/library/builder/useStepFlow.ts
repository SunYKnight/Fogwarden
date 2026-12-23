import { useCallback, useEffect, useRef, useState } from 'react';
import { nextOpenChoice, nextStepId, type BuilderStep, type StepId } from './flow';

const EVERY_STEP: StepId[] = ['level', 'race', 'class', 'abilities', 'background', 'features', 'spells', 'equipment'];

/**
 * Where the DM is in the builder: the step shown, the steps seen and the unfolded choice. `nextId` is the element
 * id of the Next button, which gets the focus once the last open choice of a step is made.
 */
export function useStepFlow(steps: BuilderStep[], levelingUp: boolean, nextId: string) {
  const [stepId, setStepId] = useState<StepId>(levelingUp ? 'level' : 'race');
  // Next walks a new character through every step once; a level-up only stops where something is open.
  const [visited, setVisited] = useState<ReadonlySet<StepId>>(() => new Set(levelingUp ? EVERY_STEP : ['race']));
  // The unfolded choice: `key` itself, or with `after` the next open one behind it.
  const [focus, setFocus] = useState<{ after: boolean; key: string | null }>({ after: true, key: null });

  const step = steps.find((s) => s.id === stepId) ?? steps[0]!;
  const activeKey = focus.after ? (nextOpenChoice(step, focus.key) ?? focus.key) : focus.key;
  const next = steps.find((s) => s.id === nextStepId(steps, step.id, visited)) ?? step;

  // With the last open choice of a step made, Enter goes on: the focus moves to Next.
  const before = useRef({ id: step.id, open: step.open });
  useEffect(() => {
    if (before.current.id === step.id && before.current.open > 0 && step.open === 0) {
      document.getElementById(nextId)?.focus();
    }
    before.current = { id: step.id, open: step.open };
  }, [step.id, step.open, nextId]);

  const toggle = useCallback(
    (key: string) => setFocus({ after: false, key: key === activeKey ? null : key }),
    [activeKey],
  );
  const goTo = useCallback((id: StepId, key: string | null = null) => {
    setStepId(id);
    setVisited((seen) => (seen.has(id) ? seen : new Set([...seen, id])));
    setFocus(key === null ? { after: true, key: null } : { after: false, key });
  }, []);
  /** Unfolds the next open choice behind `key`; from the top for null. */
  const openAfter = useCallback((key: string | null) => setFocus({ after: true, key }), []);
  return { step, next, visited, activeKey, toggle, goTo, openAfter };
}

export type StepFlow = ReturnType<typeof useStepFlow>;
