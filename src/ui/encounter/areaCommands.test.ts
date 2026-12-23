import { beforeEach, describe, expect, it } from 'vitest';
import { createEncounter, createMap, createMarkerTemplate, type Encounter, type MarkerTemplate } from '@/core/model';
import { createPc, nextTurn } from '@/state/encounterActions';
import { useEncounterStore } from '@/state/encounterStore';
import { chosenLifetime, chosenSource, placementNote, placeTemplate } from './areaCommands';
import {
  DEFAULT_AREA_OPTIONS,
  FROM_COMBATANT,
  FROM_ITEM,
  FROM_NONE,
  useEncounterUi,
  type AreaOptions,
} from './encounterUiStore';

function fight(...names: string[]): Encounter {
  const encounter = createEncounter('Fight', 'c1', null);
  encounter.combatants = names.map((name) => ({
    ...createPc({ name, armorClass: 12, maxHp: 20, senses: {}, visionSource: true }),
    id: name.toLowerCase(),
  }));
  return encounter;
}

const options = (change: Partial<AreaOptions>): AreaOptions => ({ ...DEFAULT_AREA_OPTIONS, ...change });
const fogCloud: MarkerTemplate = {
  ...createMarkerTemplate('Fog Cloud'),
  durationRounds: 600,
  concentration: true,
  effect: { sight: 'obscured', light: null, difficultTerrain: false, note: '' },
};
const PLACE = { origin: { x: 22.5, y: 22.5, elevationFt: 0 }, directionDeg: 0, custom: true };

describe("the picker's lifetime", () => {
  it('follows the template unless the DM chose', () => {
    expect(chosenLifetime(options({}), fogCloud)).toEqual({ kind: 'concentration', rounds: 600 });
    expect(chosenLifetime(options({ lasts: 'rounds', rounds: 3.4 }), fogCloud)).toEqual({ kind: 'rounds', rounds: 3 });
    expect(chosenLifetime(options({ lasts: 'until-removed' }), fogCloud)).toEqual({ kind: 'until-removed' });
    expect(chosenLifetime(options({ lasts: 'concentration' }), createMarkerTemplate('Wall'))).toEqual({
      kind: 'concentration',
    });
  });
});

describe("the picker's source", () => {
  it('is the selected creature, else the one whose turn it is, else nobody', () => {
    const before = fight('Ann', 'Bo');
    expect(chosenSource(options({}), before, null)).toEqual({ kind: 'none' });
    expect(chosenSource(options({}), before, 'bo')).toEqual({ kind: 'combatant', id: 'bo' });
    nextTurn(before);
    expect(chosenSource(options({}), before, null)).toEqual({ kind: 'combatant', id: 'ann' });
    expect(chosenSource(options({}), before, 'bo')).toEqual({ kind: 'combatant', id: 'bo' });
  });

  it('is the creature, item or nobody the DM picked', () => {
    const e = fight('Ann', 'Bo');
    expect(chosenSource(options({ from: `${FROM_COMBATANT}bo` }), e, 'ann')).toEqual({ kind: 'combatant', id: 'bo' });
    expect(chosenSource(options({ from: `${FROM_COMBATANT}gone` }), e, 'ann')).toEqual({ kind: 'none' });
    expect(chosenSource(options({ from: FROM_ITEM, item: 'Smoke bomb' }), e, 'ann')).toEqual({
      kind: 'text',
      text: 'Smoke bomb',
    });
    expect(chosenSource(options({ from: FROM_ITEM, item: ' ' }), e, 'ann')).toEqual({ kind: 'none' });
    expect(chosenSource(options({ from: FROM_NONE }), e, 'ann')).toEqual({ kind: 'none' });
  });
});

describe('placing an area', () => {
  beforeEach(() => {
    useEncounterStore.getState().close();
    useEncounterUi.setState({ areaOptions: DEFAULT_AREA_OPTIONS, areaTargetsId: null });
    const map = createMap({ name: 'm', image: null, squaresX: 10, squaresY: 10, pxPerSquare: 50 });
    useEncounterStore.getState().open(fight('Elara', 'Goblin'), map);
    useEncounterStore.getState().update((d) => nextTurn(d));
  });

  it('casts it into the encounter from the creature whose turn it is, as its template says', () => {
    expect(placementNote(fogCloud)).toBe('from Elara, concentration · 600 rounds');
    placeTemplate(fogCloud, PLACE);
    const { encounter, map } = useEncounterStore.getState();
    expect(encounter!.markers).toMatchObject([
      { label: 'Fog Cloud', templateId: null, sourceCombatantId: 'elara', concentration: true },
    ]);
    expect(encounter!.combatants[0]!.concentrating).toBe(true);
    expect(map!.regions).toEqual([]);
    expect(useEncounterUi.getState().inspectorTab).toBe('areas');
  });

  it('saves it into the map when it is part of the place, and asks nothing the next time', () => {
    useEncounterUi.setState({ areaOptions: options({ lasts: 'map' }) });
    expect(placementNote(fogCloud)).toBe('part of the map');
    placeTemplate(fogCloud, PLACE);
    const { encounter, map } = useEncounterStore.getState();
    expect(encounter!.markers).toEqual([]);
    expect(map!.regions.map((r) => [r.name, r.kind])).toEqual([['Fog Cloud', 'obscured']]);
    expect(encounter!.log.at(-1)?.text).toBe('Fog Cloud added to the map');
    expect(useEncounterUi.getState().areaOptions).toEqual(DEFAULT_AREA_OPTIONS);
    useEncounterStore.getState().undo();
    expect(useEncounterStore.getState().map!.regions).toEqual([]);
  });
});
