import { describe, expect, it } from 'vitest';
import { BitSet } from '@/core/binary';
import {
  createCreature,
  createEncounter,
  createMap,
  defaultPlayerPrivacy,
  freshCombatState,
  PARTY_VIEW,
  type BattleMap,
  type Combatant,
  type Encounter,
  type PlayerPrivacy,
} from '@/core/model';
import type { Item } from '@/core/items';
import type { Spell } from '@/core/spells';
import { HeightField } from '@/core/terrain/heightfield';
import {
  exploreBySource,
  FOG_EXPLORED,
  FOG_VISIBLE,
  fogSize,
  viewFog,
  type FogCells,
  type FogSources,
} from '@/core/vision/fog';
import { computeVisibility } from '@/core/vision/visibility';
import {
  characterDetails,
  filterEncounterForPlayers,
  filterMapForPlayers,
  healthBand,
  ownCharacter,
  playerMapInputs,
  playerSheet,
  type PlayerViewOptions,
} from './playerFilter';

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
    notes: 'DM secret',
    ...freshCombatState(null),
    ...extra,
  };
}

function secretMap(): BattleMap {
  const map = createMap({ name: 'm', image: null, squaresX: 4, squaresY: 1, pxPerSquare: 50 });
  const opening = {
    wallId: 'w1',
    segment: 0,
    t: 0.5,
    widthFt: 5,
    heightFt: 7,
    sillFt: 0,
    kind: 'door' as const,
    state: 'closed' as const,
  };
  const region = {
    name: 'r',
    polygon: [
      { x: 0, y: 0 },
      { x: 5, y: 0 },
      { x: 5, y: 5 },
    ],
    kind: 'note' as const,
    light: null,
    sound: null,
    color: '#ff0000',
  };
  return {
    ...map,
    notes: 'map secret',
    openings: [
      { ...opening, id: 'secret', secret: true },
      { ...opening, id: 'plain', secret: false },
    ],
    regions: [
      { ...region, id: 'hidden', hiddenFromPlayers: true, notes: 'trap' },
      { ...region, id: 'shown', hiddenFromPlayers: false, notes: 'DM note' },
    ],
  };
}

// Four cells in a row: the first is visible, the second only explored.
const FOG: FogCells = {
  size: fogSize(createMap({ name: 'm', image: null, squaresX: 4, squaresY: 1, pxPerSquare: 50 }).grid, 1),
  cells: Uint8Array.from([FOG_VISIBLE, FOG_EXPLORED, 0, 0]),
};

function encounterWith(combatants: Combatant[], extra: Partial<Encounter> = {}): Encounter {
  return { ...createEncounter('e', 'c1', null), combatants, ...extra };
}

function privateView(privacy: Partial<PlayerPrivacy>): PlayerViewOptions {
  return {
    showTurnOrder: false,
    standees: true,
    diagonalRule: '5-5-5',
    privacy: { ...defaultPlayerPrivacy(), ...privacy },
    tokenOf: (c) => c.token,
    typeIconOf: () => null,
  };
}

describe('filterMapForPlayers', () => {
  it('drops closed secret doors, hidden regions and notes', () => {
    const map = secretMap();
    const filtered = filterMapForPlayers(map, encounterWith([]));
    expect(filtered.openings.map((o) => o.id)).toEqual(['plain']);
    expect(filtered.regions.map((r) => r.id)).toEqual(['shown']);
    expect(filtered.regions[0]!.notes).toBe('');
    expect(filtered.notes).toBe('');
    expect(JSON.stringify(filtered)).not.toMatch(/"id":"secret"|trap|DM note|map secret/);
  });

  it('turns an opened secret door into a plain door and changes its inputs key', () => {
    const map = secretMap();
    const closed = encounterWith([]);
    const opened = encounterWith([], { openingStates: { secret: 'open' } });
    const filtered = filterMapForPlayers(map, opened);
    expect(filtered.openings.find((o) => o.id === 'secret')?.secret).toBe(false);
    expect(playerMapInputs(map, opened)).not.toBe(playerMapInputs(map, closed));
  });

  it('blanks every name, tag, save and lock the player page never shows', () => {
    const base = secretMap();
    const at = { x: 0, y: 0, elevationFt: 0 };
    const texture = { id: 't', name: 'SECRET texture', asset: { area: 'data' as const, path: 'a.png' }, sizeFt: 5 };
    const map: BattleMap = {
      ...base,
      name: 'SECRET lair',
      tags: ['SECRET tag'],
      walls: [
        {
          id: 'w1',
          points: [at, { x: 5, y: 0 }],
          closed: false,
          heightFt: 10,
          thicknessFt: 1,
          baseFt: null,
          material: 'stone',
          blocksSight: false,
          blocksMovement: false,
          blocksLight: false,
        },
      ],
      openings: base.openings.map((o) => ({ ...o, state: 'locked' as const })),
      rooms: [
        {
          id: 'r1',
          name: 'SECRET vault',
          polygon: [at, at, at],
          floorFt: null,
          ceilingFt: 10,
          roof: true,
          roofMaterial: 'stone',
        },
      ],
      regions: [
        ...base.regions.map((r) => ({ ...r, name: 'SECRET region' })),
        { ...base.regions[1]!, id: 'gloom', kind: 'light' as const, light: 'magical-darkness' as const },
      ],
      lights: [
        {
          id: 'l1',
          name: 'SECRET light',
          position: at,
          brightFt: 5,
          dimFt: 5,
          color: '#ffffff',
          enabled: true,
          attachedTo: null,
        },
      ],
      props: [
        {
          id: 'p1',
          name: 'SECRET mimic',
          asset: { area: 'data', path: 'chest.glb' },
          position: [0, 0, 0],
          rotationDeg: [0, 0, 0],
          scale: [1, 1, 1],
          projectMap: false,
          occludesSight: true,
          blocksMovement: true,
          walkable: false,
        },
      ],
      textures: [{ ...texture, tint: '#ffffff' }],
    };
    // A field a later version adds stays with the DM until it is listed.
    const later = { ...map, futureNote: 'SECRET field' };
    const filtered = filterMapForPlayers(later, encounterWith([], { openingStates: { plain: 'locked' } }));
    expect(JSON.stringify(filtered)).not.toMatch(/SECRET|locked|magical-darkness/);
    expect(filtered.walls[0]).toMatchObject({ blocksSight: true, blocksMovement: true });
    expect(filtered.props).toHaveLength(1);
    expect(filtered.regions.map((r) => r.id)).toEqual(['shown']);
  });

  it('depends on a hidden combatant only while a light follows it', () => {
    const map = secretMap();
    const light = { name: '', position: { x: 0, y: 0, elevationFt: 0 }, brightFt: 5, dimFt: 5, color: '#ffffff' };
    const lit = { ...map, lights: [{ ...light, id: 'l', enabled: true, attachedTo: 'lurker' }] };
    const shown = encounterWith([combatant('lurker')]);
    const hidden = encounterWith([combatant('lurker', { hiddenFromPlayers: true })]);
    expect(playerMapInputs(map, hidden)).toBe(playerMapInputs(map, shown));
    expect(playerMapInputs(lit, hidden)).not.toBe(playerMapInputs(lit, shown));
  });

  it('removes lights carried by hidden combatants', () => {
    const light = {
      id: 'torch',
      name: 'Torch',
      position: { x: 0, y: 0, elevationFt: 0 },
      brightFt: 20,
      dimFt: 20,
      color: '#ffffff',
      enabled: true,
      attachedTo: 'lurker',
    };
    const map = { ...secretMap(), lights: [light] };
    const lurker = combatant('lurker', { hiddenFromPlayers: true });
    expect(filterMapForPlayers(map, encounterWith([lurker])).lights).toEqual([]);
    expect(filterMapForPlayers(map, encounterWith([{ ...lurker, hiddenFromPlayers: false }])).lights).toHaveLength(1);
  });
});

describe('filterEncounterForPlayers', () => {
  it('never sends hidden combatants and sends others only in visible cells', () => {
    const encounter = encounterWith([
      combatant('hidden-in-view', { hiddenFromPlayers: true }),
      combatant('hidden-pc', { side: 'player', hiddenFromPlayers: true }),
      combatant('in-view'),
      combatant('remembered', { position: { x: 7.5, y: 2.5, elevationFt: 0 } }),
      combatant('dark', { position: { x: 12.5, y: 2.5, elevationFt: 0 } }),
      combatant('unplaced', { position: null }),
      combatant('pc-far', { side: 'player', position: { x: 17.5, y: 2.5, elevationFt: 0 } }),
    ]);
    const filtered = filterEncounterForPlayers(encounter, secretMap(), FOG);
    expect(filtered.combatants.map((c) => c.id)).toEqual(['in-view', 'pc-far']);
    expect(JSON.stringify(filtered)).not.toMatch(/DM secret|hidden/);
    expect(filterEncounterForPlayers(encounter, secretMap(), null).combatants.map((c) => c.id)).toEqual(['pc-far']);
  });

  it('hides whose turn it is when that combatant is not shown', () => {
    const encounter = encounterWith([combatant('lurker', { hiddenFromPlayers: true }), combatant('in-view')], {
      round: 1,
      turnIndex: 0,
    });
    expect(filterEncounterForPlayers(encounter, null, FOG).activeCombatantId).toBeNull();
    expect(filterEncounterForPlayers({ ...encounter, turnIndex: 1 }, null, FOG).activeCombatantId).toBe('in-view');
  });

  it('keeps only shared markers and door states without closed secret doors', () => {
    const marker = {
      id: 'm1',
      templateId: null,
      label: '',
      shape: 'sphere' as const,
      sizeFt: 20,
      widthFt: 5,
      heightFt: 20,
      origin: { x: 0, y: 0, elevationFt: 0 },
      directionDeg: 0,
      color: '#ff0000',
      opacity: 0.4,
    };
    const encounter = encounterWith([], {
      markers: [
        { ...marker, id: 'shared', visibleToPlayers: true },
        { ...marker, id: 'dm-only', visibleToPlayers: false },
      ],
      openingStates: { secret: 'locked', plain: 'open' },
    });
    const filtered = filterEncounterForPlayers(encounter, secretMap(), FOG);
    expect(filtered.markers.map((m) => m.id)).toEqual(['shared']);
    expect(filtered.openingStates).toEqual({ plain: 'open' });
    const opened = filterEncounterForPlayers({ ...encounter, openingStates: { secret: 'open' } }, secretMap(), FOG);
    expect(opened.openingStates).toEqual({ secret: 'open' });
  });

  it('shares what an area does, not who made it, how long it lasts or the DM note', () => {
    const smoke = {
      id: 'smoke',
      templateId: null,
      label: 'Smoke',
      shape: 'sphere' as const,
      sizeFt: 10,
      widthFt: 5,
      heightFt: 10,
      origin: { x: 2.5, y: 2.5, elevationFt: 0 },
      directionDeg: 0,
      color: '#cccccc',
      opacity: 0.5,
      visibleToPlayers: true,
      effect: { sight: 'obscured' as const, light: null, difficultTerrain: true, note: 'DC 13 to see the trap' },
      save: { ability: 'con' as const, dc: 13, damage: '2d6', damageType: 'poison' as const, halfOnSuccess: true },
      sourceCombatantId: 'lurker',
      sourceText: 'Wand of smoke',
      expires: { round: 4, turnOf: 'lurker', at: 'start' as const },
      concentration: true,
    };
    const encounter = encounterWith([], { markers: [smoke, { ...smoke, id: 'unseen', visibleToPlayers: false }] });
    const [shared, ...others] = filterEncounterForPlayers(encounter, secretMap(), FOG).markers;
    expect(others).toEqual([]);
    expect(shared!.effect).toEqual({ sight: 'obscured', light: null, difficultTerrain: true, note: '' });
    expect(Object.keys(shared!).sort()).toEqual(
      Object.keys(smoke)
        .filter((k) => !['save', 'sourceCombatantId', 'sourceText', 'expires', 'concentration'].includes(k))
        .sort(),
    );
  });

  it('passes the fixed lights the DM switched, and nothing while none was', () => {
    const light = {
      name: 'Brazier',
      position: { x: 2.5, y: 2.5, elevationFt: 3 },
      brightFt: 20,
      dimFt: 20,
      color: '#ffcc88',
      enabled: true,
    };
    const map = {
      ...secretMap(),
      lights: [
        { ...light, id: 'brazier', attachedTo: null },
        { ...light, id: 'lantern', attachedTo: 'lurker' },
      ],
    };
    expect(filterEncounterForPlayers(encounterWith([]), map, FOG)).not.toHaveProperty('lightStates');
    const switched = encounterWith([], { lightStates: { brazier: false, lantern: false, gone: true } });
    expect(filterEncounterForPlayers(switched, map, FOG).lightStates).toEqual({ brazier: false });
  });

  it('gives every combatant a health band instead of hit points', () => {
    const encounter = encounterWith([
      combatant('goblin', { hp: { current: 2, max: 7, temp: 0 } }),
      combatant('pc', { side: 'player', hp: { current: 1, max: 30, temp: 0 } }),
    ]);
    const [goblin, pc] = filterEncounterForPlayers(encounter, null, FOG, privateView({ enemyHealth: true })).combatants;
    expect(goblin).toMatchObject({ id: 'goblin', health: 'critical' });
    expect(goblin).not.toHaveProperty('hp');
    expect(pc).toMatchObject({ id: 'pc', health: 'critical' });
    expect(pc).not.toHaveProperty('hp');
  });

  it('hides the health of enemies only, by default', () => {
    const encounter = encounterWith([
      combatant('goblin', { hp: { current: 2, max: 7, temp: 0 } }),
      combatant('wolf', { side: 'ally' }),
      combatant('villager', { side: 'neutral' }),
      combatant('pc', { side: 'player', hp: { current: 1, max: 30, temp: 0 } }),
    ]);
    const [goblin, wolf, villager, pc] = filterEncounterForPlayers(encounter, null, FOG).combatants;
    expect(goblin).not.toHaveProperty('health');
    expect(wolf).toMatchObject({ health: 'healthy' });
    expect(villager).toMatchObject({ health: 'healthy' });
    expect(pc).toMatchObject({ health: 'critical' });
  });

  it('sends real enemy names by default', () => {
    const encounter = encounterWith([combatant('g1', { name: 'Goblin 1' })]);
    expect(filterEncounterForPlayers(encounter, null, FOG).combatants[0]!.name).toBe('Goblin 1');
  });

  it('numbers enemies in the order of their real names, never sending those names', () => {
    const encounter = encounterWith([
      combatant('g10', { name: 'Goblin 10' }),
      combatant('pc', { side: 'player', name: 'Thorin' }),
      combatant('hidden', { name: 'Assassin 1', hiddenFromPlayers: true }),
      combatant('g2', { name: 'Goblin 2' }),
      combatant('fogged', { name: 'Hobgoblin 1', position: { x: 12.5, y: 2.5, elevationFt: 0 } }),
      combatant('wolf', { side: 'ally', name: 'Wolf 1' }),
      combatant('b1', { name: 'Bugbear 1' }),
    ]);
    const filtered = filterEncounterForPlayers(encounter, null, FOG, privateView({ enemyNames: 'numbered' }));
    expect(filtered.combatants.map((c) => [c.id, c.name])).toEqual([
      ['g10', 'Enemy 3'],
      ['pc', 'Thorin'],
      ['g2', 'Enemy 2'],
      ['wolf', 'Wolf 1'],
      ['b1', 'Enemy 1'],
    ]);
    expect(JSON.stringify(filtered)).not.toMatch(/Goblin|Bugbear|Assassin/);
    // Initiative order and fog leave every number with its creature.
    const visible = { x: 2.5, y: 2.5, elevationFt: 0 };
    const moved = encounter.combatants.map((c) => (c.id === 'fogged' ? { ...c, position: visible } : c)).reverse();
    const later = filterEncounterForPlayers(encounterWith(moved), null, FOG, privateView({ enemyNames: 'numbered' }));
    expect(Object.fromEntries(later.combatants.map((c) => [c.id, c.name]))).toEqual({
      b1: 'Enemy 1',
      g2: 'Enemy 2',
      g10: 'Enemy 3',
      fogged: 'Enemy 4',
      pc: 'Thorin',
      wolf: 'Wolf 1',
    });
  });

  it('sends no enemy names when the DM chooses none', () => {
    const encounter = encounterWith([
      combatant('g1', { name: 'Goblin 1' }),
      combatant('pc', { side: 'player', name: 'Thorin' }),
    ]);
    const filtered = filterEncounterForPlayers(encounter, null, FOG, privateView({ enemyNames: 'none' }));
    expect(filtered.combatants.map((c) => c.name)).toEqual(['', 'Thorin']);
    expect(JSON.stringify(filtered)).not.toContain('Goblin');
  });

  it('sends the creature type icon of shown library creatures only', () => {
    const goblin = { area: 'content' as const, id: 'goblin' };
    const encounter = encounterWith([combatant('goblin', { creature: goblin }), combatant('pc', { side: 'player' })]);
    const [shown, pc] = filterEncounterForPlayers(encounter, null, FOG, {
      ...privateView({}),
      diagonalRule: '5-10-5',
      tokenOf: () => null,
      typeIconOf: (c) => (c.creature ? 'humanoid' : null),
    }).combatants;
    expect(shown).toMatchObject({ id: 'goblin', typeIcon: 'humanoid' });
    expect(pc).not.toHaveProperty('typeIcon');
    expect(filterEncounterForPlayers(encounter, null, FOG).combatants[0]).not.toHaveProperty('typeIcon');
    expect(
      filterEncounterForPlayers(encounter, null, FOG, { ...privateView({}), diagonalRule: '5-10-5' }).diagonalRule,
    ).toBe('5-10-5');
  });
});

describe('healthBand', () => {
  it('cuts at thirds of the maximum, the boundaries counting to the better band', () => {
    expect(healthBand({ current: 9, max: 9, temp: 0 })).toBe('healthy');
    expect(healthBand({ current: 6, max: 9, temp: 0 })).toBe('healthy');
    expect(healthBand({ current: 5, max: 9, temp: 0 })).toBe('wounded');
    expect(healthBand({ current: 3, max: 9, temp: 0 })).toBe('wounded');
    expect(healthBand({ current: 2, max: 9, temp: 0 })).toBe('critical');
    expect(healthBand({ current: 0, max: 9, temp: 0 })).toBe('down');
    expect(healthBand({ current: -3, max: 9, temp: 0 })).toBe('down');
  });
});

describe('character sheets', () => {
  it('belong to the view of their own shown player character only, never to another view or the party', () => {
    const encounter = encounterWith([
      combatant('thorin', { side: 'player' }),
      combatant('elara', { side: 'player' }),
      combatant('hidden-pc', { side: 'player', hiddenFromPlayers: true }),
      combatant('goblin'),
    ]);
    expect(ownCharacter(encounter, 'thorin')?.id).toBe('thorin');
    expect(ownCharacter(encounter, 'elara')?.id).toBe('elara');
    expect(ownCharacter(encounter, PARTY_VIEW)).toBeUndefined();
    expect(ownCharacter(encounter, 'goblin')).toBeUndefined();
    expect(ownCharacter(encounter, 'hidden-pc')).toBeUndefined();
    expect(ownCharacter(encounterWith([combatant(PARTY_VIEW, { side: 'player' })]), PARTY_VIEW)).toBeUndefined();
  });

  it('come from the stat block without a sheet file, expertise where the bonus holds proficiency twice', () => {
    const creature = {
      ...createCreature('Awen'),
      kind: 'player' as const,
      level: 1,
      abilities: { str: 10, dex: 14, con: 10, int: 10, wis: 12, cha: 10 },
      savingThrows: { dex: 4 },
      skills: { stealth: 6, perception: 3 },
      traits: [{ name: 'Keen Senses', description: 'Sees far.' }],
    };
    const { sheet, spells } = characterDetails(creature, undefined, new Map());
    expect(sheet.savingThrows.dex).toEqual({ proficient: true, bonus: 4 });
    expect(sheet.savingThrows.wis).toEqual({ proficient: false, bonus: 1 });
    expect(sheet.skills.stealth).toEqual({ proficiency: 'expertise', bonus: 6 });
    expect(sheet.skills.perception).toEqual({ proficiency: 'proficient', bonus: 3 });
    expect(sheet.skills.acrobatics).toEqual({ proficiency: 'none', bonus: 2 });
    expect(sheet.features).toEqual([{ name: 'Keen Senses', source: '', text: 'Sees far.' }]);
    expect(spells).toEqual({});
  });

  it("carry the stat block's attacks and check bonuses to the own view only", () => {
    const attack = (toHit: number) => ({
      kind: 'melee-weapon' as const,
      toHit,
      reachFt: 5,
      rangeFt: null,
      targets: 'one target',
      damage: [{ formula: '1d8+3', type: 'slashing' as const }],
    });
    const creature = {
      ...createCreature('Thorin'),
      kind: 'player' as const,
      abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 },
      savingThrows: { str: 5 },
      skills: { athletics: 5 },
      actions: [
        { name: 'Longsword', description: '', attack: attack(5) },
        { name: 'Second Wind', description: '', attack: null },
      ],
      bonusActions: [{ name: 'Dagger', description: '', attack: attack(3) }],
    };
    const thorin = combatant('thorin', { side: 'player' });
    const sheet = playerSheet(thorin, creature);
    expect(sheet.attacks?.map((a) => [a.name, a.toHit, a.bonusAction])).toEqual([
      ['Longsword', 5, false],
      ['Dagger', 3, true],
    ]);
    expect(sheet.checks?.saves).toMatchObject({ str: 5, dex: 1 });
    expect(sheet.checks?.skills).toMatchObject({ athletics: 5, stealth: 1 });
    expect(playerSheet(thorin, null)).not.toHaveProperty('attacks');
    const shared = filterEncounterForPlayers(
      encounterWith([thorin, combatant('elara', { side: 'player' })]),
      null,
      null,
    );
    expect(shared).not.toHaveProperty('sheet');
    for (const c of shared.combatants) {
      expect(c).not.toHaveProperty('attacks');
      expect(c).not.toHaveProperty('checks');
    }
  });

  it('carry the library texts of the spells they name', () => {
    const creature = { ...createCreature('Awen'), kind: 'player' as const };
    const base = characterDetails(creature, undefined, new Map()).sheet;
    const stored = {
      ...base,
      spells: [
        { name: 'Aid', level: 2, status: 'prepared' as const, source: 'Cleric', spell: 'aid' },
        { name: 'Lost', level: 1, status: 'known' as const, source: 'Cleric', spell: 'gone' },
      ],
    };
    const aid: Spell = {
      id: 'aid',
      name: 'Aid',
      level: 2,
      school: 'Abjuration',
      castingTime: '1 action',
      range: '30 feet',
      components: 'V, S, M',
      duration: '8 hours',
      ritual: false,
      classes: ['Cleric'],
      source: 'SRD',
      createdAt: null,
      updatedAt: null,
      description: 'Bolsters allies.',
    };
    const { sheet, spells } = characterDetails(creature, stored, new Map([['aid', aid]]));
    expect(sheet).toBe(stored);
    expect(Object.keys(spells)).toEqual(['aid']);
    expect(spells.aid).toMatchObject({ school: 'Abjuration', description: 'Bolsters allies.' });
  });

  it('carry the texts of their own items for their player; other views and the DM copy get none', () => {
    const creature = { ...createCreature('Awen'), kind: 'player' as const };
    const base = characterDetails(creature, undefined, new Map()).sheet;
    const state = { quantity: 1, equipped: false, attuned: false };
    const carried = (name: string, item: string | null) => ({ name, item, ...state });
    const stored = { ...base, inventory: [carried('Cloak', 'cloak'), carried('Lost', 'gone'), carried('Rope', null)] };
    const item = (id: string, name: string, description: string): Item => ({
      id,
      name,
      type: 'Wondrous item',
      rarity: 'Uncommon',
      attunement: 'yes',
      cost: '50 gp',
      weight: '1 lb.',
      source: 'SRD',
      createdAt: null,
      updatedAt: null,
      description,
    });
    const library = new Map([
      ['cloak', item('cloak', 'Cloak of Elvenkind', 'Hides the wearer.')],
      ['srd-rope', item('srd-rope', 'rope', 'Holds 500 pounds.')],
      ['ring', item('ring', 'Ring', 'Never carried.')],
    ]);
    const { items } = characterDetails(creature, stored, new Map(), library);
    // By library id, else by name; never an item the character does not carry.
    expect(Object.keys(items ?? {})).toEqual(['Cloak', 'Rope']);
    expect(items?.Cloak).toEqual({
      type: 'Wondrous item',
      rarity: 'Uncommon',
      attunement: 'yes',
      description: 'Hides the wearer.',
    });
    expect(characterDetails(creature, stored, new Map())).not.toHaveProperty('items');
    // What every update and every other view carries holds no library text.
    const awen = combatant('awen', { side: 'player' });
    const shared = filterEncounterForPlayers(encounterWith([awen, combatant('elara', { side: 'player' })]), null, null);
    expect(JSON.stringify([shared, playerSheet(awen, creature)])).not.toContain('Hides the wearer');
  });

  it('tell the exhaustion level to the own view only; other views get just the condition', () => {
    const tired = combatant('thorin', { side: 'player', conditions: ['exhaustion'], exhaustionLevel: 2 });
    expect(playerSheet(tired, null).exhaustion).toBe(2);
    const untold = combatant('thorin', { side: 'player', conditions: ['exhaustion'] });
    expect(playerSheet(untold, null).exhaustion).toBe(1);
    expect(playerSheet(combatant('elara', { side: 'player', conditions: ['prone'] }), null)).not.toHaveProperty(
      'exhaustion',
    );
    const shared = filterEncounterForPlayers(encounterWith([tired]), null, null);
    expect(shared.combatants[0]).toMatchObject({ conditions: ['exhaustion'] });
    expect(JSON.stringify(shared)).not.toContain('exhaustionLevel');
    expect(shared.combatants[0]).not.toHaveProperty('exhaustion');
  });
});

describe('which creatures players see', () => {
  // 4 x 4 squares at two fog cells per square: 8 x 8 cells of 2.5 ft.
  const size = fogSize(createMap({ name: 'm', image: null, squaresX: 4, squaresY: 4, pxPerSquare: 50 }).grid, 2);
  const fogWith = (visible: [number, number][]) => {
    const cells = new Uint8Array(64);
    visible.forEach(([col, row]) => (cells[row * 8 + col] = FOG_VISIBLE));
    return { size, cells };
  };
  const shown = (c: Combatant, visible: [number, number][]) =>
    filterEncounterForPlayers(encounterWith([c]), null, fogWith(visible)).combatants.length === 1;

  it('shows a creature when any cell of its space is visible, whichever side it is seen from', () => {
    // A medium goblin in square (1, 1) covers cells 2..3 in both directions.
    const goblin = combatant('goblin', { position: { x: 7.5, y: 7.5, elevationFt: 0 } });
    expect(shown(goblin, [[2, 2]])).toBe(true);
    expect(shown(goblin, [[3, 3]])).toBe(true);
    expect(
      shown(goblin, [
        [1, 2],
        [4, 3],
        [2, 4],
      ]),
    ).toBe(false);
  });

  it('counts the whole space of large creatures', () => {
    // A large ogre on the corner between squares (0..1, 0..1) covers cells 0..3.
    const ogre = combatant('ogre', { size: 'large', position: { x: 5, y: 5, elevationFt: 0 } });
    expect(shown(ogre, [[0, 0]])).toBe(true);
    expect(shown(ogre, [[3, 3]])).toBe(true);
    expect(shown(ogre, [[4, 4]])).toBe(false);
  });
});

describe('per-character views', () => {
  // Four squares in a row, one fog cell each; a wall at x = 10 splits them.
  const map: BattleMap = {
    ...createMap({ name: 'm', image: null, squaresX: 4, squaresY: 1, pxPerSquare: 50 }),
    walls: [
      {
        id: 'w1',
        points: [
          { x: 10, y: 0 },
          { x: 10, y: 5 },
        ],
        closed: false,
        heightFt: 10,
        thicknessFt: 0.5,
        baseFt: null,
        material: 'stone',
        blocksSight: true,
        blocksMovement: true,
        blocksLight: true,
      },
    ],
  };
  const terrain = HeightField.fromMap(map);
  const size = fogSize(map.grid, 1);
  const at = (x: number) => ({ x, y: 2.5, elevationFt: 0 });
  const pc = (id: string, x: number) => combatant(id, { side: 'player', visionSource: true, position: at(x) });

  function look(encounter: Encounter, explored: Map<string, BitSet>) {
    const state = { openingStates: {}, combatants: encounter.combatants, cellsPerSquare: 1 };
    const visible = computeVisibility(map, terrain, state);
    exploreBySource(explored, visible, new BitSet(4));
    const sources: FogSources = { size, visible, explored, revealed: new BitSet(4), hidden: new BitSet(4) };
    const view = (ids: string[]) => {
      const fog = viewFog(sources, ids);
      return {
        cells: Array.from(fog.cells),
        ids: filterEncounterForPlayers(encounter, map, fog).combatants.map((c) => c.id),
      };
    };
    return { thorin: view(['thorin']), elara: view(['elara']), party: view(['thorin', 'elara']) };
  }

  it('shows a character only what it sees and the party what anyone sees', () => {
    const goblin = combatant('goblin', { position: at(12.5) });
    const seen = look(encounterWith([pc('thorin', 2.5), pc('elara', 17.5), goblin]), new Map());
    expect(seen.thorin).toEqual({ cells: [FOG_VISIBLE, FOG_VISIBLE, 0, 0], ids: ['thorin', 'elara'] });
    expect(seen.elara).toEqual({ cells: [0, 0, FOG_VISIBLE, FOG_VISIBLE], ids: ['thorin', 'elara', 'goblin'] });
    expect(seen.party.cells).toEqual([FOG_VISIBLE, FOG_VISIBLE, FOG_VISIBLE, FOG_VISIBLE]);
    expect(seen.party.ids).toEqual(['thorin', 'elara', 'goblin']);
  });

  it('remembers explored cells per character and gives the party their union', () => {
    const explored = new Map<string, BitSet>();
    const goblin = combatant('goblin', { position: at(12.5) });
    look(encounterWith([pc('thorin', 2.5), pc('elara', 17.5), goblin]), explored);
    const later = look(encounterWith([pc('thorin', 2.5), pc('elara', 7.5), goblin]), explored);
    expect(later.thorin.cells).toEqual([FOG_VISIBLE, FOG_VISIBLE, 0, 0]);
    expect(later.elara.cells).toEqual([FOG_VISIBLE, FOG_VISIBLE, FOG_EXPLORED, FOG_EXPLORED]);
    expect(later.party.cells).toEqual([FOG_VISIBLE, FOG_VISIBLE, FOG_EXPLORED, FOG_EXPLORED]);
    expect(later.party.ids).toEqual(['thorin', 'elara']);
  });
});
