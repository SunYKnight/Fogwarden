import { describe, expect, it } from 'vitest';
import { createMap, type BattleMap, type Prop } from '@/core/model';
import { HeightField } from '@/core/terrain/heightfield';
import { dragTokenPoint, snapTokenPoint } from './tokenPlacement';

const map = createMap({ name: 'm', image: null, squaresX: 6, squaresY: 4, pxPerSquare: 70 });
const terrain = HeightField.fromMap(map);
const at = (x: number, y: number, elevationFt = 0) => ({ x, y, elevationFt });

/** The east half of the map is a gallery 10 ft up. */
const gallery: BattleMap = {
  ...map,
  rooms: [
    {
      id: 'r1',
      name: 'Gallery',
      polygon: [at(15, 0), at(30, 0), at(30, 20), at(15, 20)].map(({ x, y }) => ({ x, y })),
      floorFt: 10,
      ceilingFt: 10,
      roof: false,
      roofMaterial: 'stone',
    },
  ],
};

/** A 5x5 ft platform, 3 ft high, on the square with the centre (12.5, 12.5). */
const platform: Prop = {
  id: 'p1',
  name: 'Platform',
  asset: { area: 'data', path: 'platform.glb' },
  position: [12.5, 0, 12.5],
  rotationDeg: [0, 0, 0],
  scale: [1, 1, 1],
  projectMap: false,
  occludesSight: true,
  blocksMovement: true,
  walkable: true,
  bounds: { min: [-2.5, 0, -2.5], max: [2.5, 3, 2.5] },
};

describe('snapTokenPoint', () => {
  it('puts one-square creatures on square centres', () => {
    expect(snapTokenPoint(at(9.9, 0.2), 'medium', map, terrain)).toEqual(at(7.5, 2.5));
    expect(snapTokenPoint(at(10.1, 4), 'tiny', map, terrain)).toMatchObject({ x: 12.5, y: 2.5 });
  });

  it('puts two-square creatures on grid corners', () => {
    expect(snapTokenPoint(at(11, 9), 'large', map, terrain)).toMatchObject({ x: 10, y: 10 });
  });

  it('keeps the footprint on the map', () => {
    expect(snapTokenPoint(at(29, -3), 'huge', map, terrain)).toMatchObject({ x: 22.5, y: 7.5 });
  });

  it('takes the elevation from the terrain', () => {
    const hill = terrain.clone();
    hill.data.fill(6);
    expect(snapTokenPoint(at(3, 3, 6), 'small', map, hill).elevationFt).toBe(6);
  });

  it('stands on a raised room floor', () => {
    expect(snapTokenPoint(at(17, 3, 10), 'medium', gallery, terrain)).toEqual(at(17.5, 2.5, 10));
  });

  it('stands on the walkable prop that was clicked, not on others', () => {
    const top = at(12, 12, 3);
    expect(snapTokenPoint(top, 'medium', { ...map, props: [platform] }, terrain).elevationFt).toBe(3);
    const statue = { ...platform, walkable: false };
    expect(snapTokenPoint(top, 'medium', { ...map, props: [statue] }, terrain).elevationFt).toBe(0);
  });
});

describe('dragTokenPoint', () => {
  it('walks up to a raised floor and down again', () => {
    expect(dragTokenPoint(at(2.5, 2.5), at(17, 3, 10), 'medium', gallery, terrain).elevationFt).toBe(10);
    expect(dragTokenPoint(at(17.5, 2.5, 10), at(3, 3), 'medium', gallery, terrain).elevationFt).toBe(0);
  });

  it('keeps a flyer as high above the ground it flies to', () => {
    expect(dragTokenPoint(at(2.5, 2.5, 20), at(17, 3, 10), 'medium', gallery, terrain).elevationFt).toBe(30);
  });

  it('steps onto a platform and off it without floating', () => {
    const withPlatform = { ...map, props: [platform] };
    const up = dragTokenPoint(at(2.5, 12.5), at(12, 12, 3), 'medium', withPlatform, terrain);
    expect(up).toEqual(at(12.5, 12.5, 3));
    expect(dragTokenPoint(up, at(3, 12), 'medium', withPlatform, terrain)).toEqual(at(2.5, 12.5));
  });

  it('lifts a token left on the terrain below a raised floor onto it', () => {
    expect(dragTokenPoint(at(17.5, 2.5), at(23, 3, 10), 'medium', gallery, terrain).elevationFt).toBe(10);
  });
});
