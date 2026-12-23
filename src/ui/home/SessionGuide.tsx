import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Encounter } from '@/core/model';
import { useAppStore } from '@/state/appStore';
import { useLinkServersStore } from '@/sync/linkCards';
import { Button, Term } from '../kit';
import { usePlayerWindowStore } from '../playerWindow';
import { finishSessionGuide } from './onboarding';
import { SAMPLE_ENCOUNTER_ID } from './sampleContent';
import {
  GUIDE_ANCHORS,
  GUIDE_STEPS,
  guideBaseline,
  guideStepDone,
  placeGuideCard,
  useSessionGuide,
  type GuideBox,
  type GuideSide,
  type GuideStep,
} from './sessionGuide';

interface StepSpec {
  title: ReactNode;
  text: ReactNode;
  side: GuideSide;
}

const STEPS: Record<GuideStep, StepSpec> = {
  place: {
    title: 'Place tokens',
    text: (
      <>
        Drag a token to move it; the distance shows while you drag. Creatures not on the map yet are placed from the
        &quot;not on map&quot; chip.
      </>
    ),
    side: 'inside',
  },
  initiative: {
    title: (
      <>
        Roll <Term k="initiative">initiative</Term>
      </>
    ),
    text: 'Rolls for everyone and sorts the turn order on the left.',
    side: 'below',
  },
  start: {
    title: 'Start combat',
    text: 'Round 1 begins with the highest initiative; the strip marks whose turn it is.',
    side: 'below',
  },
  attack: {
    title: 'Attack',
    text: (
      <>
        Pick one of the current creature&apos;s attacks in the dock below the map and choose the target; the roll is
        checked against its <Term k="ac">AC</Term> and the result goes to the log.
      </>
    ),
    side: 'above',
  },
  next: {
    title: 'Next turn',
    text: (
      <>
        Hands the <Term k="turn">turn</Term> to the next creature in the order (Space).
      </>
    ),
    side: 'below',
  },
  players: {
    title: 'Show players',
    text: "Open the player window on a second screen, or start LAN and hand out each player's link.",
    side: 'right',
  },
};

/** Card size before the first measurement. */
const CARD = { width: 300, height: 160 };

interface Measured {
  /** Null while the control is not on screen; the card then waits at the top of the window. */
  target: GuideBox | null;
  card: { width: number; height: number };
}

function anchorBox(step: GuideStep): GuideBox | null {
  const rect = document.querySelector(`[data-guide="${GUIDE_ANCHORS[step]}"]`)?.getBoundingClientRect();
  return rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null;
}

/**
 * The step after `from` from the encounter as it is now; after the last one the guide ends for good. A repeated
 * call for a step already left changes nothing.
 */
async function advance(from: number, encounter: Encounter): Promise<void> {
  const current = useSessionGuide.getState().step === from;
  if (current && from + 1 < GUIDE_STEPS.length) {
    useSessionGuide.setState({ step: from + 1, baseline: guideBaseline(encounter) });
  } else if (current) {
    useAppStore.getState().notify('First session done: the sample encounter is yours to explore.', 'success');
    await finishSessionGuide();
  }
}

/**
 * Hints for a new DM's first fight in the sample ambush, each next to the control it is about and advancing
 * when the DM does what it says. Started by "Open sample" on Home (`openSampleEncounter`).
 */
export function SessionGuide({ encounter }: { encounter: Encounter }) {
  const { step, baseline } = useSessionGuide();
  const reportError = useAppStore((s) => s.reportError);
  const windowOpen = usePlayerWindowStore((s) => s.open);
  const linksRunning = useLinkServersStore((s) => s.lanHosts.length > 0 || s.onlineBase !== null);
  const playersShown = windowOpen || linksRunning;
  const [measured, setMeasured] = useState<Measured>({ target: null, card: CARD });
  const cardRef = useRef<HTMLElement>(null);
  const id = step === null ? undefined : GUIDE_STEPS[step];
  const spec = id !== undefined && encounter.id === SAMPLE_ENCOUNTER_ID ? STEPS[id] : null;

  useEffect(() => {
    if (id !== undefined && spec && baseline === null) {
      useSessionGuide.setState({ baseline: guideBaseline(encounter) });
    } else if (id !== undefined && spec && baseline && guideStepDone(id, encounter, baseline, playersShown)) {
      advance(step!, encounter).catch(reportError);
    }
  }, [id, step, spec, baseline, encounter, playersShown, reportError]);

  // Polled: controls move with layout changes no event reports.
  useEffect(() => {
    let timer = 0;
    if (spec && id !== undefined) {
      const measure = () => {
        const card = cardRef.current;
        const next: Measured = {
          target: anchorBox(id),
          card: card ? { width: card.offsetWidth, height: card.offsetHeight } : CARD,
        };
        setMeasured((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      };
      measure();
      timer = window.setInterval(measure, 250);
    }
    return () => window.clearInterval(timer);
  }, [spec, id]);

  const view = { width: window.innerWidth, height: window.innerHeight };
  const { target, card } = measured;
  const at = placeGuideCard(target ?? { left: 0, top: 0, ...view }, card, view, target && spec ? spec.side : 'inside');
  return spec
    ? createPortal(
        <>
          {target && (
            <div
              className="guide-highlight"
              style={{ left: target.left - 4, top: target.top - 4, width: target.width + 8, height: target.height + 8 }}
            />
          )}
          <aside ref={cardRef} className="guide-card" aria-label="First session guide" style={at}>
            <span className="muted small">
              First session · step {(step ?? 0) + 1} of {GUIDE_STEPS.length}
            </span>
            <strong>{spec.title}</strong>
            <p>{spec.text}</p>
            <div className="row">
              <Button label="Skip step" variant="ghost" onClick={() => advance(step!, encounter).catch(reportError)} />
              <div className="spacer" />
              <Button
                icon="close"
                label="End guide"
                variant="ghost"
                onClick={() => finishSessionGuide().catch(reportError)}
              />
            </div>
          </aside>
        </>,
        document.body,
      )
    : null;
}
