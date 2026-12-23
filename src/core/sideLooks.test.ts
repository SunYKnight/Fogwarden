import { describe, expect, it } from 'vitest';
import { SIDE_MATERIALS, type MapTexture, type Wall } from './model';
import {
  BUILTIN_SIDE_ORDER,
  isProjected,
  sideLook,
  sideLookKey,
  sideLookName,
  sideLookSizeFt,
  wallChoice,
  withWallLook,
} from './sideLooks';

const moss: MapTexture = {
  id: 't1',
  name: 'Mossy stone',
  asset: { area: 'data', path: 'library/maps/m1/assets/moss.png' },
  sizeFt: 4,
  tint: '#88aa88',
};

const wall: Wall = {
  id: 'w1',
  points: [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
  ],
  closed: false,
  heightFt: 10,
  thicknessFt: 1,
  baseFt: null,
  material: 'brick',
  blocksSight: true,
  blocksMovement: true,
  blocksLight: true,
};

describe('side looks', () => {
  it('offers every material but the projected battlemap as a built-in with pictures', () => {
    expect([...BUILTIN_SIDE_ORDER].sort()).toEqual(SIDE_MATERIALS.filter((m) => m !== 'projected').sort());
  });

  it('reads walls of older maps, which name no texture, as their built-in material', () => {
    const look = sideLook(undefined, wallChoice(wall));
    expect(look).toEqual({ material: 'brick', texture: null });
    expect(sideLookName(look)).toBe('Red brick');
    expect(sideLookSizeFt(look)).toBe(5);
    expect(isProjected(look)).toBe(false);
  });

  it("shows the map's own texture instead of the material, with its scale", () => {
    const look = sideLook([moss], wallChoice({ ...wall, texture: 't1' }));
    expect(look.texture).toBe(moss);
    expect(sideLookName(look)).toBe('Mossy stone');
    expect(sideLookSizeFt(look)).toBe(4);
  });

  it('falls back to the material when the texture is gone from the map', () => {
    const look = sideLook([], wallChoice({ ...wall, material: 'projected', texture: 't1' }));
    expect(look).toEqual({ material: 'projected', texture: null });
    expect(isProjected(look)).toBe(true);
  });

  it('keys looks by what they render, so equal looks share pictures and materials', () => {
    const own = sideLook([moss], { material: 'stone', texture: 't1' });
    const copy = sideLook([{ ...moss, id: 't2', name: 'Copy' }], { material: 'brick', texture: 't2' });
    expect(sideLookKey(own)).toBe(sideLookKey(copy));
    const untinted = sideLook([{ ...moss, tint: '#ffffff' }], { material: 'stone', texture: 't1' });
    expect(sideLookKey(own)).not.toBe(sideLookKey(untinted));
    const stone = sideLookKey({ material: 'stone', texture: null });
    expect(stone).not.toBe(sideLookKey({ material: 'brick', texture: null }));
  });

  it('dresses every wall alike and leaves the rest of the map', () => {
    const map = { walls: [wall, { ...wall, id: 'w2', texture: 't1' }], notes: 'kept' };
    const dressed = withWallLook(map, { material: 'stone', texture: null });
    expect(dressed.notes).toBe('kept');
    expect(dressed.walls.map((w) => [w.id, w.material, w.texture])).toEqual([
      ['w1', 'stone', null],
      ['w2', 'stone', null],
    ]);
    expect(map.walls[0]!.material).toBe('brick');
  });
});
