import { describe, expect, it } from 'vitest';
import { createEncounter, type Encounter } from '@/core/model';
import { spawnCombatant } from '@/state/encounterActions';
import { SAMPLE_CHARACTERS } from './sampleParty';
import { GUIDE_ANCHORS, GUIDE_STEPS, guideBaseline, guideStepDone, placeGuideCard } from './sessionGuide';

function encounter(): Encounter {
  const { creature } = SAMPLE_CHARACTERS.thorin;
  const ref = { area: 'content', id: creature.id } as const;
  const thorin = spawnCombatant(creature, ref, { hpMode: 'average', side: 'player', takenNames: [] });
  const position = { x: 5, y: 5, elevationFt: 0 };
  return { ...createEncounter('Test', 'campaign', null), combatants: [{ ...thorin, position }] };
}

describe('session guide steps', () => {
  it('counts a moved token, not the start position', () => {
    const e = encounter();
    const base = guideBaseline(e);
    expect(guideStepDone('place', e, base, false)).toBe(false);
    e.combatants[0]!.position = { x: 10, y: 5, elevationFt: 0 };
    expect(guideStepDone('place', e, base, false)).toBe(true);
  });

  it('counts only rolls logged after the step began', () => {
    const e = encounter();
    e.log.push({ id: 'old', at: '2026-01-01T00:00:00.000Z', kind: 'roll', text: 'Initiative' });
    const base = guideBaseline(e);
    expect(guideStepDone('attack', e, base, false)).toBe(false);
    e.log.push({ id: 'new', at: '2026-01-01T00:00:01.000Z', kind: 'damage', text: 'Thorin hits' });
    expect(guideStepDone('attack', e, base, false)).toBe(true);
  });

  it('follows initiative, combat start, turns and the player view', () => {
    const e = encounter();
    const base = guideBaseline(e);
    expect(guideStepDone('initiative', e, base, false)).toBe(false);
    e.combatants[0]!.initiative = 12;
    expect(guideStepDone('initiative', e, base, false)).toBe(true);
    expect(guideStepDone('start', e, base, false)).toBe(false);
    e.round = 1;
    expect(guideStepDone('start', e, base, false)).toBe(true);
    const started = guideBaseline(e);
    expect(guideStepDone('next', e, started, false)).toBe(false);
    e.round = 2;
    expect(guideStepDone('next', e, started, false)).toBe(true);
    expect(guideStepDone('players', e, base, false)).toBe(false);
    expect(guideStepDone('players', e, base, true)).toBe(true);
  });
});

describe('guide anchors', () => {
  // The guide finds controls by attribute alone: a source must carry each.
  const sources = Object.values(
    import.meta.glob<string>('../**/*.tsx', { query: '?raw', import: 'default', eager: true }),
  ).join('\n');

  it('gives every step a control of its own', () => {
    expect(new Set(Object.values(GUIDE_ANCHORS)).size).toBe(GUIDE_STEPS.length);
  });

  it.each(GUIDE_STEPS)('has a control marked for the %s step', (step) => {
    expect(sources).toContain(`data-guide="${GUIDE_ANCHORS[step]}"`);
  });
});

describe('placeGuideCard', () => {
  const view = { width: 1600, height: 900 };
  const card = { width: 300, height: 150 };

  it('puts the card beside, below, above the right end or in the corner of its control', () => {
    const button = { left: 60, top: 800, width: 200, height: 32 };
    expect(placeGuideCard(button, card, view, 'right')).toEqual({ left: 272, top: 738 });
    expect(placeGuideCard({ left: 80, top: 90, width: 220, height: 30 }, card, view, 'below')).toEqual({
      left: 80,
      top: 132,
    });
    expect(placeGuideCard({ left: 300, top: 600, width: 1000, height: 250 }, card, view, 'above')).toEqual({
      left: 988,
      top: 438,
    });
    expect(placeGuideCard({ left: 300, top: 50, width: 1000, height: 500 }, card, view, 'inside')).toEqual({
      left: 988,
      top: 388,
    });
  });

  it('keeps the card inside the window', () => {
    expect(placeGuideCard({ left: 1500, top: 880, width: 80, height: 20 }, card, view, 'right')).toEqual({
      left: 1288,
      top: 738,
    });
  });
});
