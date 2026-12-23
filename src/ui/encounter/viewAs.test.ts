import { describe, expect, it } from 'vitest';
import { BitSet } from '@/core/binary';
import { createEncounter, freshCombatState, PARTY_VIEW, type Combatant, type Encounter } from '@/core/model';
import { FOG_VISIBLE, type FogCells, type FogSources } from '@/core/vision/fog';
import { viewAsChoice, viewAsChoices, viewAsFog } from './viewAs';

function combatant(id: string, extra: Partial<Combatant> = {}): Combatant {
  return {
    id,
    creature: null,
    name: id,
    side: 'enemy',
    size: 'medium',
    armorClass: 12,
    hp: { current: 10, max: 10, temp: 0 },
    initiative: null,
    conditions: [],
    position: { x: 2.5, y: 2.5, elevationFt: 0 },
    facingDeg: 0,
    senses: {},
    visionSource: false,
    hiddenFromPlayers: false,
    token: null,
    notes: '',
    ...freshCombatState(null),
    ...extra,
  };
}

function encounterWith(combatants: Combatant[]): Encounter {
  return { ...createEncounter('Ambush', 'campaign', null), combatants };
}

describe('viewAsChoices', () => {
  it('offers the party and each character shown to players, as player links name them', () => {
    const encounter = encounterWith([
      combatant('thorin', { name: 'Thorin', side: 'player' }),
      combatant('goblin', { name: 'Goblin 1' }),
      combatant('ally', { name: 'Guard', side: 'ally', visionSource: true }),
      combatant('spy', { name: 'Spy', side: 'player', hiddenFromPlayers: true }),
    ]);
    expect(viewAsChoices(encounter)).toEqual([
      { id: PARTY_VIEW, name: 'Party' },
      { id: 'thorin', name: 'Thorin' },
    ]);
  });
});

describe('viewAsChoice', () => {
  const encounter = encounterWith([combatant('thorin', { name: 'Thorin', side: 'player' })]);

  it('keeps the DM view, the party and present characters', () => {
    expect(viewAsChoice(encounter, null)).toBeNull();
    expect(viewAsChoice(encounter, PARTY_VIEW)?.name).toBe('Party');
    expect(viewAsChoice(encounter, 'thorin')?.name).toBe('Thorin');
  });

  it('falls back to the DM view when the character is gone or there is no encounter', () => {
    expect(viewAsChoice(encounter, 'elara')).toBeNull();
    expect(viewAsChoice(null, PARTY_VIEW)).toBeNull();
  });
});

describe('viewAsFog', () => {
  const size = { cellsX: 2, cellsY: 1, cellFt: 5 };
  const party: FogCells = { size, cells: new Uint8Array([FOG_VISIBLE, FOG_VISIBLE]) };
  const sources: FogSources = {
    size,
    visible: new Map([
      ['thorin', new Uint8Array([FOG_VISIBLE, 0])],
      ['elara', new Uint8Array([0, FOG_VISIBLE])],
    ]),
    explored: new Map(),
    revealed: new BitSet(2),
    hidden: new BitSet(2),
  };

  it('gives the party the party fog and a character only what it sees', () => {
    expect(viewAsFog(PARTY_VIEW, party, sources)).toBe(party);
    expect(Array.from(viewAsFog('thorin', party, sources)?.cells ?? [])).toEqual([FOG_VISIBLE, 0]);
  });

  it('has no character fog before the first visibility result', () => {
    expect(viewAsFog('thorin', null, null)).toBeNull();
  });
});
