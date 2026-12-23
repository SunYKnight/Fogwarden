import { describe, expect, it } from 'vitest';
import {
  createCreature,
  createMap,
  type AreaDimensions,
  type AreaEffect,
  type AreaMarker,
  type CreatureSize,
  type MapPoint,
  type Region,
} from '../model';
import {
  areaDamage,
  combatantsInArea,
  damageResponse,
  regionEffect,
  regionsFromArea,
  saveBonus,
  standingIn,
} from './areaEffects';

const grid = createMap({ name: 'g', image: null, squaresX: 30, squaresY: 30, pxPerSquare: 50 }).grid;

function token(id: string, x: number, y: number, size: CreatureSize = 'medium') {
  const position: MapPoint | null = { x, y, elevationFt: 0 };
  return { id, size, position };
}

function area(dimensions: Partial<AreaDimensions>, origin: MapPoint, directionDeg = 0) {
  return { shape: 'sphere' as const, sizeFt: 20, widthFt: 5, heightFt: 20, ...dimensions, origin, directionDeg };
}

const ids = (list: { id: string }[]) => list.map((c) => c.id);

describe('targets inside an area', () => {
  it('finds tokens with a footprint square inside a 20 ft sphere', () => {
    const fireball = area({}, { x: 50, y: 50, elevationFt: 0 });
    const tokens = [
      token('centre', 52.5, 52.5),
      token('edge', 67.5, 52.5),
      token('outside', 72.5, 52.5),
      token('large-touching', 70, 50, 'large'),
      token('large-outside', 75, 50, 'large'),
      { id: 'unplaced', size: 'medium' as const, position: null },
    ];
    expect(ids(combatantsInArea(fireball, grid, tokens))).toEqual(['centre', 'edge', 'large-touching']);
  });

  it('follows the direction of a line', () => {
    const bolt = area({ shape: 'line', sizeFt: 30, widthFt: 5 }, { x: 0, y: 12.5, elevationFt: 0 });
    const tokens = [token('end', 27.5, 12.5), token('beside', 27.5, 17.5), token('beyond', 32.5, 12.5)];
    expect(ids(combatantsInArea(bolt, grid, tokens))).toEqual(['end']);
    const south = area({ shape: 'line', sizeFt: 30, widthFt: 5 }, { x: 27.5, y: 0, elevationFt: 0 }, 90);
    expect(ids(combatantsInArea(south, grid, tokens))).toEqual(['end', 'beside']);
  });
});

describe('saves and damage', () => {
  const creature = createCreature('Ice troll');
  creature.abilities = { ...creature.abilities, dex: 8, con: 18 };
  creature.savingThrows = { con: 7 };
  creature.damageResistances = ['fire'];
  creature.damageImmunities = ['poison', 'bludgeoning, piercing, and slashing from nonmagical weapons'];
  creature.damageVulnerabilities = ['cold'];

  it('uses the proficient save, else the ability modifier, else nothing', () => {
    expect(saveBonus(creature, 'con')).toBe(7);
    expect(saveBonus(creature, 'dex')).toBe(-1);
    expect(saveBonus(null, 'dex')).toBe(0);
  });

  it('reads plain damage types and ignores qualified weapon entries', () => {
    expect(damageResponse(creature, 'fire')).toBe('resistant');
    expect(damageResponse(creature, 'poison')).toBe('immune');
    expect(damageResponse(creature, 'cold')).toBe('vulnerable');
    expect(damageResponse(creature, 'bludgeoning')).toBe('normal');
    expect(damageResponse(null, 'fire')).toBe('normal');
  });

  it('halves on a save first, then applies resistance or vulnerability, rounding down', () => {
    expect(areaDamage(27, false, true, 'normal')).toBe(27);
    expect(areaDamage(27, true, true, 'normal')).toBe(13);
    expect(areaDamage(27, true, false, 'normal')).toBe(0);
    expect(areaDamage(27, false, true, 'resistant')).toBe(13);
    expect(areaDamage(27, true, true, 'resistant')).toBe(6);
    expect(areaDamage(27, true, true, 'vulnerable')).toBe(26);
    expect(areaDamage(27, false, true, 'immune')).toBe(0);
  });
});

describe('rules of the ground a creature stands on', () => {
  const map = createMap({ name: 'g', image: null, squaresX: 30, squaresY: 30, pxPerSquare: 50 });
  const effect = { sight: 'clear' as const, light: null, difficultTerrain: false, note: '' };

  function placed(label: string, change: Partial<AreaEffect>, x = 50, y = 50): AreaMarker {
    return {
      ...area({ sizeFt: 10 }, { x, y, elevationFt: 0 }),
      id: label,
      templateId: null,
      label,
      color: '#888888',
      opacity: 0.4,
      visibleToPlayers: true,
      effect: { ...effect, ...change },
    };
  }

  function region(name: string, kind: Region['kind'], light: Region['light'] = null): Region {
    return {
      id: name,
      name,
      polygon: [
        { x: 100, y: 100 },
        { x: 120, y: 100 },
        { x: 120, y: 120 },
        { x: 100, y: 120 },
      ],
      kind,
      light,
      color: '#000000',
      hiddenFromPlayers: false,
      notes: `${name} note`,
      sound: null,
    };
  }

  it('lists what placed areas do where the token stands', () => {
    const markers = [
      placed('Fog Cloud', { sight: 'obscured' }),
      placed('Web', { difficultTerrain: true, note: 'DEX save or restrained' }),
      placed('Darkness', { light: 'magical-darkness' }, 120, 120),
    ];
    expect(standingIn(token('in', 52.5, 52.5), map, markers)).toEqual([
      { kind: 'obscured', source: 'Fog Cloud', note: '' },
      { kind: 'difficult', source: 'Web', note: 'DEX save or restrained' },
    ]);
    expect(standingIn(token('dark', 122.5, 122.5), map, markers).map((s) => s.kind)).toEqual(['magical-darkness']);
    expect(standingIn(token('out', 2.5, 2.5), map, markers)).toEqual([]);
    expect(standingIn({ size: 'medium', position: null }, map, markers)).toEqual([]);
  });

  it('counts map regions the same way, names hazards and ignores bright light and notes', () => {
    const regions = [
      region('Rubble', 'difficult'),
      region('Fog bank', 'obscured'),
      region('Crypt', 'light', 'darkness'),
      region('Pit', 'hazard'),
      region('Skylight', 'light', 'bright'),
      region('Secret', 'note'),
    ];
    const spikes = placed('Spikes', { difficultTerrain: true }, 100, 100);
    const here = standingIn(token('t', 102.5, 102.5), { ...map, regions }, [spikes]);
    expect(here.map((s) => `${s.kind}: ${s.source}`)).toEqual([
      'difficult: Spikes',
      'obscured: Fog bank',
      'darkness: Crypt',
      'hazard: Pit',
    ]);
  });

  it('reads the rules of a region as an effect', () => {
    expect(regionEffect(region('Fog bank', 'obscured'))).toMatchObject({ sight: 'obscured', difficultTerrain: false });
    expect(regionEffect(region('Crypt', 'light', 'magical-darkness'))?.light).toBe('magical-darkness');
    expect(regionEffect(region('Rubble', 'difficult'))?.difficultTerrain).toBe(true);
    expect(regionEffect(region('Pool', 'water'))).toBeNull();
    expect(regionEffect(region('Unlit', 'light'))).toBeNull();
  });
});

describe('an area made part of the map', () => {
  const fog = { sight: 'obscured' as const, light: 'dim' as const, difficultTerrain: true, note: 'Cold' };

  it('becomes one region per rule, shaped like the area', () => {
    const cube = area({ shape: 'cube', sizeFt: 10 }, { x: 20, y: 25, elevationFt: 0 });
    const regions = regionsFromArea({ ...cube, label: 'Mire', color: '#556655', effect: fog }, grid);
    expect(regions.map((r) => [r.kind, r.light])).toEqual([
      ['obscured', null],
      ['light', 'dim'],
      ['difficult', null],
    ]);
    expect(new Set(regions.map((r) => r.id)).size).toBe(3);
    expect(regions[0]).toMatchObject({ name: 'Mire', color: '#556655', notes: 'Cold', hiddenFromPlayers: false });
    expect(regions[0]!.polygon).toEqual([
      { x: 20, y: 20 },
      { x: 30, y: 20 },
      { x: 30, y: 30 },
      { x: 20, y: 30 },
    ]);
    expect(regions.map((r) => regionEffect(r)?.note)).toEqual(['Cold', 'Cold', 'Cold']);
  });

  it('becomes a hazard region without rules', () => {
    const pit = { ...area({}, { x: 50, y: 50, elevationFt: 0 }), label: 'Lava', color: '#ff5500' };
    expect(regionsFromArea(pit, grid).map((r) => r.kind)).toEqual(['hazard']);
  });
});
