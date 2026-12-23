import { produce } from 'immer';
import { beforeEach, describe, expect, it } from 'vitest';
import { createEncounter, createMap, createMarkerTemplate, type Combatant, type Encounter } from '@/core/model';
import { regionsFromArea } from '@/core/rules/areaEffects';
import {
  areaFromTemplate,
  areasOf,
  describeAreaLife,
  endArea,
  placeArea,
  roundsLeft,
  setAreaLife,
  settleAreas,
  templateLifetime,
  type AreaLifetime,
  type AreaSource,
} from './areaLifetime';
import { advanceTurn, leaveCombat, rollConcentrationSave, setCondition, settleHpChange } from './combatRules';
import { applyDamage, createPc, removeCombatant } from './encounterActions';
import { onEncounterChange, useEncounterStore } from './encounterStore';

function combatant(name: string): Combatant {
  return { ...createPc({ name, armorClass: 12, maxHp: 20, senses: {}, visionSource: true }), id: name.toLowerCase() };
}

function fight(...names: string[]): Encounter {
  const encounter = createEncounter('Fight', 'c1', null);
  encounter.combatants = names.map(combatant);
  return encounter;
}

const noCreature = () => null;
const texts = (e: Encounter) => e.log.map((l) => l.text);
const labels = (e: Encounter) => e.markers.map((m) => m.label);
const by = (id: string): AreaSource => ({ kind: 'combatant', id });
const ORIGIN = { x: 12.5, y: 12.5, elevationFt: 0 };

function place(e: Encounter, name: string, lifetime: AreaLifetime, source: AreaSource): string {
  const template = { ...createMarkerTemplate(name), id: name.toLowerCase().replaceAll(' ', '-') };
  const marker = areaFromTemplate(e, template, { origin: ORIGIN, directionDeg: 0 }, lifetime, source);
  placeArea(e, marker);
  return marker.id;
}

describe('what a template says about its lifetime', () => {
  it('reads rounds and concentration', () => {
    expect(templateLifetime({})).toEqual({ kind: 'until-removed' });
    expect(templateLifetime({ durationRounds: 10 })).toEqual({ kind: 'rounds', rounds: 10 });
    expect(templateLifetime({ concentration: true })).toEqual({ kind: 'concentration' });
    expect(templateLifetime({ concentration: true, durationRounds: 100 })).toEqual({
      kind: 'concentration',
      rounds: 100,
    });
  });
});

describe('areas that last for rounds', () => {
  it('ends when the turn it was placed in comes round again that many rounds later', () => {
    const e = fight('Ann', 'Bo', 'Cy');
    advanceTurn(e, noCreature);
    advanceTurn(e, noCreature);
    place(e, 'Smoke', { kind: 'rounds', rounds: 2 }, { kind: 'text', text: 'Smoke bomb (item)' });
    expect(e.markers[0]).toMatchObject({ sourceText: 'Smoke bomb (item)', expires: { round: 3, turnOf: 'bo' } });
    expect(texts(e)).toContain('Smoke placed by Smoke bomb (item) (2 rounds left)');
    expect(roundsLeft(e, e.markers[0]!.expires!)).toBe(2);
    // Cy, then Ann of round 2: less than a round gone, two begun rounds left.
    advanceTurn(e, noCreature);
    advanceTurn(e, noCreature);
    expect(roundsLeft(e, e.markers[0]!.expires!)).toBe(2);
    advanceTurn(e, noCreature);
    expect(roundsLeft(e, e.markers[0]!.expires!)).toBe(1);
    advanceTurn(e, noCreature);
    advanceTurn(e, noCreature);
    expect(labels(e)).toEqual(['Smoke']);
    advanceTurn(e, noCreature);
    expect(e.round).toBe(3);
    expect(labels(e)).toEqual([]);
    expect(texts(e)).toContain('Smoke ended (duration over)');
  });

  it('counts from the first turn when placed before combat', () => {
    const e = fight('Ann', 'Bo');
    place(e, 'Grease', { kind: 'rounds', rounds: 1 }, { kind: 'none' });
    expect(e.markers[0]!.expires).toEqual({ round: 2, turnOf: 'ann', at: 'start' });
    advanceTurn(e, noCreature);
    advanceTurn(e, noCreature);
    expect(labels(e)).toEqual(['Grease']);
    advanceTurn(e, noCreature);
    expect(labels(e)).toEqual([]);
  });

  it('still ends a round late when the combatant that marks its turn is gone', () => {
    const e = fight('Ann', 'Bo', 'Cy');
    advanceTurn(e, noCreature);
    advanceTurn(e, noCreature);
    place(e, 'Smoke', { kind: 'rounds', rounds: 1 }, { kind: 'none' });
    removeCombatant(e, 'bo');
    while (e.round < 3) advanceTurn(e, noCreature);
    expect(labels(e)).toEqual([]);
  });

  it('keeps the rounds it has left when combat ends', () => {
    const e = fight('Ann', 'Bo', 'Cy');
    while (e.round < 2) advanceTurn(e, noCreature);
    place(e, 'Smoke', { kind: 'rounds', rounds: 5 }, { kind: 'none' });
    while (e.round < 5) advanceTurn(e, noCreature);
    expect(describeAreaLife(e, e.markers[0]!)).toBe('2 rounds left');
    leaveCombat(e);
    expect(describeAreaLife(e, e.markers[0]!)).toBe('2 rounds left');
    advanceTurn(e, noCreature);
    expect(describeAreaLife(e, e.markers[0]!)).toBe('2 rounds left');
  });

  it('ends with the concentration an incapacitating condition breaks', () => {
    const store = useEncounterStore.getState();
    store.open(fight('Elara', 'Goblin'), null);
    store.update((d) => void place(d, 'Web', { kind: 'concentration' }, by('elara')));
    store.update((d) => setCondition(d, d.combatants[0]!, 'stunned', true));
    const e = useEncounterStore.getState().encounter!;
    expect(labels(e)).toEqual([]);
    expect(texts(e).slice(-2)).toEqual(['Elara loses concentration (stunned)', 'Web ended (Elara lost concentration)']);
  });

  it('lasts until removed without a duration, or without anybody to count turns by', () => {
    const e = fight('Ann');
    place(e, 'Rubble', { kind: 'until-removed' }, { kind: 'none' });
    expect(describeAreaLife(e, e.markers[0]!)).toBe('until removed');
    const empty = fight();
    place(empty, 'Smoke', { kind: 'rounds', rounds: 3 }, { kind: 'none' });
    expect(empty.markers[0]!.expires).toBeUndefined();
  });
});

describe('areas held by concentration', () => {
  it('starts the concentration of its caster and says so', () => {
    const e = fight('Elara', 'Goblin');
    advanceTurn(e, noCreature);
    place(e, 'Fog Cloud', { kind: 'concentration', rounds: 600 }, by('elara'));
    expect(e.combatants[0]!.concentrating).toBe(true);
    expect(e.markers[0]).toMatchObject({ sourceCombatantId: 'elara', concentration: true });
    expect(describeAreaLife(e, e.markers[0]!)).toBe('concentration · 600 rounds left');
    expect(texts(e)).toContain('Fog Cloud placed by Elara (concentration · 600 rounds left)');
    expect(areasOf(e, 'elara')).toHaveLength(1);
    expect(areasOf(e, 'goblin')).toHaveLength(0);
  });

  it('ends when the caster drops concentration, fails the save or falls to 0 hit points', () => {
    const dropped = produce(fight('Elara'), (d) => {
      place(d, 'Fog Cloud', { kind: 'concentration' }, by('elara'));
    });
    const after = produce(dropped, (d) => {
      d.combatants[0]!.concentrating = false;
      settleAreas(d);
    });
    expect(labels(after)).toEqual([]);
    expect(texts(after)).toContain('Fog Cloud ended (Elara lost concentration)');

    const failed = produce(dropped, (d) => {
      rollConcentrationSave(d, d.combatants[0]!, 30, 0, () => 0.5);
      settleAreas(d);
    });
    expect(labels(failed)).toEqual([]);

    const downed = produce(dropped, (d) => {
      const elara = d.combatants[0]!;
      const before = elara.hp.current;
      elara.hp = applyDamage(elara.hp, 50);
      settleHpChange(d, elara, { ...elara.hp, current: before }, 50);
      settleAreas(d);
    });
    expect(labels(downed)).toEqual([]);
    expect(texts(downed)).toContain('Elara loses concentration (0 HP)');
  });

  it('keeps the area while the caster keeps concentrating', () => {
    const e = produce(fight('Elara'), (d) => {
      place(d, 'Fog Cloud', { kind: 'concentration' }, by('elara'));
      rollConcentrationSave(d, d.combatants[0]!, 1, 0, () => 0.5);
      settleAreas(d);
    });
    expect(labels(e)).toEqual(['Fog Cloud']);
  });

  it('ends the area a caster held before when it concentrates on a new one', () => {
    const e = fight('Elara');
    place(e, 'Fog Cloud', { kind: 'concentration' }, by('elara'));
    place(e, 'Smoke', { kind: 'rounds', rounds: 10 }, by('elara'));
    place(e, 'Darkness', { kind: 'concentration' }, by('elara'));
    expect(labels(e)).toEqual(['Smoke', 'Darkness']);
    expect(e.combatants[0]!.concentrating).toBe(true);
    expect(texts(e)).toContain('Fog Cloud ended: Elara concentrates on Darkness');
  });

  it('stops the concentration when the DM ends the area or its duration runs out', () => {
    const e = fight('Elara', 'Goblin');
    advanceTurn(e, noCreature);
    const id = place(e, 'Darkness', { kind: 'concentration', rounds: 1 }, by('elara'));
    // A copy: produce freezes what it shares with its base.
    const ended = produce(structuredClone(e), (d) => endArea(d, id));
    expect(labels(ended)).toEqual([]);
    expect(ended.combatants[0]!.concentrating).toBe(false);
    expect(texts(ended)).toEqual(expect.arrayContaining(['Darkness removed', 'Elara stops concentrating']));
    advanceTurn(e, noCreature);
    advanceTurn(e, noCreature);
    expect(labels(e)).toEqual([]);
    expect(e.combatants[0]!.concentrating).toBe(false);
  });

  it('is only a duration when an item or nobody is the source', () => {
    const e = fight('Elara');
    place(e, 'Fog Cloud', { kind: 'concentration', rounds: 5 }, { kind: 'text', text: 'Wand' });
    expect(e.markers[0]!.concentration).toBeUndefined();
    expect(e.markers[0]!.expires?.round).toBe(6);
    expect(e.combatants[0]!.concentrating).toBe(false);
  });
});

describe('areas of a combatant that leaves', () => {
  it('ends what it concentrated on and keeps the rest under its name', () => {
    const e = produce(fight('Shaman', 'Elara'), (d) => {
      place(d, 'Fog Cloud', { kind: 'concentration' }, by('shaman'));
      place(d, 'Web', { kind: 'rounds', rounds: 10 }, by('shaman'));
      place(d, 'Moonbeam', { kind: 'concentration' }, by('elara'));
    });
    const after = produce(e, (d) => {
      removeCombatant(d, 'shaman');
      settleAreas(d);
    });
    expect(labels(after)).toEqual(['Web', 'Moonbeam']);
    expect(after.markers[0]).toMatchObject({ sourceText: 'Shaman' });
    expect(after.markers[0]!.sourceCombatantId).toBeUndefined();
    expect(texts(after)).toContain('Fog Cloud ended (Shaman left the encounter)');
  });
});

describe('changing a placed area', () => {
  it('sets rounds, source and concentration anew', () => {
    const e = fight('Elara', 'Goblin');
    advanceTurn(e, noCreature);
    const id = place(e, 'Fog Cloud', { kind: 'until-removed' }, { kind: 'none' });
    setAreaLife(e, id, { rounds: 8, concentration: true, source: by('elara') });
    expect(e.markers[0]).toMatchObject({ sourceCombatantId: 'elara', concentration: true });
    expect(e.combatants[0]!.concentrating).toBe(true);
    expect(describeAreaLife(e, e.markers[0]!)).toBe('concentration · 8 rounds left');
    setAreaLife(e, id, { rounds: null, concentration: true, source: { kind: 'text', text: ' Trap ' } });
    expect(e.markers[0]).toMatchObject({ sourceText: 'Trap' });
    expect(e.markers[0]!.concentration).toBeUndefined();
    expect(e.markers[0]!.expires).toBeUndefined();
  });
});

describe('the encounter store', () => {
  beforeEach(() => useEncounterStore.getState().close());

  it('settles areas after every update, as one undo step with it', () => {
    const store = useEncounterStore.getState();
    store.open(fight('Elara'), null);
    store.update((d) => void place(d, 'Fog Cloud', { kind: 'concentration' }, by('elara')), 'Place');
    store.update((d) => void (d.combatants[0]!.concentrating = false), 'Drop concentration');
    expect(labels(useEncounterStore.getState().encounter!)).toEqual([]);
    store.undo();
    const back = useEncounterStore.getState().encounter!;
    expect(labels(back)).toEqual(['Fog Cloud']);
    expect(back.combatants[0]!.concentrating).toBe(true);
  });

  it('changes the map as an undo step of its own, counted for autosave and told to the mirror', () => {
    const map = createMap({ name: 'm', image: null, squaresX: 10, squaresY: 10, pxPerSquare: 50 });
    const [fogBank] = regionsFromArea(
      {
        shape: 'cube',
        sizeFt: 10,
        widthFt: 5,
        heightFt: 10,
        origin: ORIGIN,
        directionDeg: 0,
        label: 'Fog bank',
        color: '#cccccc',
        effect: { sight: 'obscured', light: null, difficultTerrain: false, note: '' },
      },
      map.grid,
    );
    const store = useEncounterStore.getState();
    store.open(fight('Elara'), map);
    const told: (unknown[] | null)[] = [];
    const stop = onEncounterChange((change) => told.push(change.patches));
    const { mapRevision, revision } = useEncounterStore.getState();
    store.updateMap((d) => void d.regions.push(fogBank!), 'Add Fog bank to the map');
    const after = useEncounterStore.getState();
    expect(after.map!.regions.map((r) => r.kind)).toEqual(['obscured']);
    expect(after.mapRevision).toBe(mapRevision + 1);
    expect(after.revision).toBe(revision);
    expect(after.canUndo).toBe(true);
    expect(store.undo()).toBe('Add Fog bank to the map');
    expect(useEncounterStore.getState().map!.regions).toEqual([]);
    expect(store.redo()).toBe('Add Fog bank to the map');
    expect(useEncounterStore.getState().map!.regions).toHaveLength(1);
    expect(useEncounterStore.getState().mapRevision).toBe(mapRevision + 3);
    expect(told).toEqual([null, null, null]);
    stop();
  });
});
