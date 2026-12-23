import type { MapPoint, Vec2 } from '../model/common';
import type { BattleMap } from '../model/map';
import type { HeightField } from '../terrain/heightfield';
import { insideVolume, propVolume } from './propVolume';
import { pointInPolygon } from './walls';

type Floors = Pick<BattleMap, 'rooms'>;
type Surfaces = Pick<BattleMap, 'rooms' | 'props'>;

// Stored heightmaps round heights, and pointer hits land a little off a face.
const TOUCH_FT = 0.1;

/** Ground under a point: the floor of the last room there that has its own, else the terrain. */
export function groundAt(map: Floors, terrain: HeightField, p: Vec2): number {
  const room = map.rooms.findLast((r) => r.floorFt !== null && pointInPolygon(p, r.polygon));
  return room?.floorFt ?? terrain.sample(p.x, p.y);
}

/**
 * What a creature at `p` stands on: a walkable prop, or one draped with the battlemap, where the point's height
 * lies within it, else the ground. A pointer hit on such a prop is a point at the height that was clicked.
 */
export function surfaceAt(map: Surfaces, terrain: HeightField, p: MapPoint): number {
  const ground = groundAt(map, terrain, p);
  const onProp =
    p.elevationFt > ground &&
    map.props.some((prop) => {
      const volume = prop.walkable || prop.projectMap ? propVolume(prop) : null;
      return (
        volume !== null &&
        p.elevationFt >= volume.bottomFt - TOUCH_FT &&
        p.elevationFt <= volume.topFt + TOUCH_FT &&
        insideVolume(volume, p)
      );
    });
  return onProp ? p.elevationFt : ground;
}

/** How far a creature at `p` flies above (or, negative, burrows below) what it stands on. */
export function heightAboveGround(map: Surfaces, terrain: HeightField, p: MapPoint): number {
  // Tokens placed before the room got its floor still stand on the terrain.
  const stands = [surfaceAt(map, terrain, p), terrain.sample(p.x, p.y)].some(
    (height) => Math.abs(p.elevationFt - height) <= TOUCH_FT,
  );
  return stands ? 0 : p.elevationFt - groundAt(map, terrain, p);
}

/**
 * Elevation of a creature moved from `from` to `to`, whose height is the one clicked: it keeps its height above
 * the ground, and steps onto a walkable prop higher than that.
 */
export function movedElevation(map: Surfaces, terrain: HeightField, from: MapPoint, to: MapPoint): number {
  const ground = groundAt(map, terrain, to);
  const surface = surfaceAt(map, terrain, to);
  const kept = ground + heightAboveGround(map, terrain, from);
  return surface > ground ? Math.max(surface, kept) : kept;
}
