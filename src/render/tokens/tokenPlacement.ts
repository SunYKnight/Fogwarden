import { movedElevation, surfaceAt } from '@/core/geometry/ground';
import type { BattleMap, CreatureSize, Grid, MapPoint } from '@/core/model';
import { footprintSquares } from '@/core/rules/space';
import type { HeightField } from '@/core/terrain/heightfield';

function snapAxis(value: number, footprintFt: number, feetPerSquare: number, mapFt: number): number {
  const half = footprintFt / 2;
  const corner = Math.round((value - half) / feetPerSquare) * feetPerSquare;
  return Math.max(half, Math.min(mapFt - half, corner + half));
}

/** Centre of the token footprint nearest to `point`, whole squares and on the map, at the height of `point`. */
function snapCentre(point: MapPoint, size: CreatureSize, grid: Grid): MapPoint {
  const fps = grid.feetPerSquare;
  const footprintFt = footprintSquares(size, grid) * fps;
  return {
    x: snapAxis(point.x, footprintFt, fps, grid.squaresX * fps),
    y: snapAxis(point.y, footprintFt, fps, grid.squaresY * fps),
    elevationFt: point.elevationFt,
  };
}

type TokenMap = Pick<BattleMap, 'grid' | 'rooms' | 'props'>;

/**
 * Where a token put down at the clicked `point` stands: its footprint covers whole squares (tiny creatures still
 * take one) and stays on the map; at its centre it stands on the walkable prop that was clicked, else on the
 * room's floor or the terrain.
 */
export function snapTokenPoint(point: MapPoint, size: CreatureSize, map: TokenMap, terrain: HeightField): MapPoint {
  const centre = snapCentre(point, size, map.grid);
  return { ...centre, elevationFt: surfaceAt(map, terrain, centre) };
}

/** Where a token dragged from `from` to the clicked `point` ends: snapped, a flyer as high above the ground. */
export function dragTokenPoint(
  from: MapPoint,
  point: MapPoint,
  size: CreatureSize,
  map: TokenMap,
  terrain: HeightField,
): MapPoint {
  const centre = snapCentre(point, size, map.grid);
  return { ...centre, elevationFt: movedElevation(map, terrain, from, centre) };
}
