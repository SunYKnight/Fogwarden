import { create } from 'zustand';
import type { Encounter } from '@/core/model';

/** The guided first session's steps in the order a fight runs. */
export const GUIDE_STEPS = ['place', 'initiative', 'start', 'attack', 'next', 'players'] as const;
export type GuideStep = (typeof GUIDE_STEPS)[number];

/**
 * `data-guide` value of the control each step points at. The controls carry the attribute themselves, so a hint
 * finds its control whatever its label or class says.
 */
export const GUIDE_ANCHORS: Record<GuideStep, string> = {
  place: 'map',
  initiative: 'roll-initiative',
  start: 'start-combat',
  attack: 'creature-dock',
  next: 'next-turn',
  players: 'players',
};

/** What the encounter looked like when a step began; a step is done once the DM changed the part it is about. */
export interface GuideBaseline {
  positions: string;
  logIds: string[];
  round: number;
  turnIndex: number;
}

interface GuideState {
  /** Index into `GUIDE_STEPS`; null while no guide runs. */
  step: number | null;
  /** Taken from the encounter when the step first shows. */
  baseline: GuideBaseline | null;
}

/** The running guide; it lives for the app session, its end is kept in the settings (`onboarding.guideDone`). */
export const useSessionGuide = create<GuideState>(() => ({ step: null, baseline: null }));

export function guideBaseline(encounter: Encounter): GuideBaseline {
  return {
    positions: encounter.combatants
      .map((c) => `${c.id}:${c.position ? `${c.position.x},${c.position.y}` : '-'}`)
      .join('|'),
    logIds: encounter.log.map((e) => e.id),
    round: encounter.round,
    turnIndex: encounter.turnIndex,
  };
}

/** Whether the DM did what `step` asks for since `base`; `playersShown`: a player window, LAN or relay runs. */
export function guideStepDone(step: GuideStep, encounter: Encounter, base: GuideBaseline, playersShown: boolean) {
  const now = guideBaseline(encounter);
  const done: Record<GuideStep, () => boolean> = {
    place: () => now.positions !== base.positions,
    initiative: () => encounter.combatants.some((c) => c.initiative !== null),
    start: () => encounter.round > 0,
    attack: () => encounter.log.some((e) => (e.kind === 'roll' || e.kind === 'damage') && !base.logIds.includes(e.id)),
    next: () => encounter.round > base.round || (encounter.round > 0 && encounter.turnIndex !== base.turnIndex),
    players: () => playersShown,
  };
  return done[step]();
}

export interface GuideBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Where a hint sits relative to its control: beside, below, above its right end, or in the bottom right corner of
 * a large one such as the map. None covers the canvas toolbar or the middle of the map.
 */
export type GuideSide = 'right' | 'below' | 'above' | 'inside';

const GAP = 12;

/** Top-left corner of the hint card next to `target`, kept inside the window `view`. */
export function placeGuideCard(
  target: GuideBox,
  card: { width: number; height: number },
  view: { width: number; height: number },
  side: GuideSide,
): { left: number; top: number } {
  const wanted = {
    right: { left: target.left + target.width + GAP, top: target.top + target.height / 2 - card.height / 2 },
    below: { left: target.left, top: target.top + target.height + GAP },
    above: { left: target.left + target.width - card.width - GAP, top: target.top - GAP - card.height },
    inside: {
      left: target.left + target.width - card.width - GAP,
      top: target.top + target.height - card.height - GAP,
    },
  }[side];
  return {
    left: Math.max(GAP, Math.min(wanted.left, view.width - card.width - GAP)),
    top: Math.max(GAP, Math.min(wanted.top, view.height - card.height - GAP)),
  };
}
