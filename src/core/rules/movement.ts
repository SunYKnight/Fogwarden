import { pointInPolygon } from '../geometry/walls';
import type { Vec2 } from '../model/common';
import type { CreatureSize } from '../model/creature';
import type { BattleMap, Grid } from '../model/map';
import type { AreaMarker } from '../model/marker';
import type { Settings } from '../model/settings';
import { footprintCells } from './space';
import { areaCells, type PlacedArea } from './templates';

/** Grid squares by `squareKey`. */
export type SquareSet = ReadonlySet<number>;

export const NO_SQUARES: SquareSet = new Set<number>();

export function squareKey(col: number, row: number, grid: Grid): number {
  return row * grid.squaresX + col;
}

/** Squares of the map whose centre lies inside `polygon`. */
export function polygonSquares(polygon: Vec2[], grid: Grid): { col: number; row: number }[] {
  const size = grid.feetPerSquare;
  const xs = polygon.map((p) => p.x);
  const ys = polygon.map((p) => p.y);
  const col0 = Math.max(0, Math.floor(Math.min(...xs) / size));
  const col1 = Math.min(grid.squaresX - 1, Math.floor(Math.max(...xs) / size));
  const row0 = Math.max(0, Math.floor(Math.min(...ys) / size));
  const row1 = Math.min(grid.squaresY - 1, Math.floor(Math.max(...ys) / size));
  const squares: { col: number; row: number }[] = [];
  for (let row = row0; row <= row1; row++) {
    for (let col = col0; col <= col1; col++) {
      if (pointInPolygon({ x: (col + 0.5) * size, y: (row + 0.5) * size }, polygon)) {
        squares.push({ col, row });
      }
    }
  }
  return squares;
}

/**
 * Squares of difficult terrain: the map's `difficult` regions and the placed areas whose effect says so. A view
 * that was not told of a region or area does not count it.
 */
export function difficultSquares(
  map: Pick<BattleMap, 'grid' | 'regions'>,
  markers: readonly (PlacedArea & Pick<AreaMarker, 'effect'>)[],
): Set<number> {
  const { grid } = map;
  const fromRegions = map.regions.filter((r) => r.kind === 'difficult').flatMap((r) => polygonSquares(r.polygon, grid));
  const fromAreas = markers.filter((m) => m.effect?.difficultTerrain).flatMap((m) => areaCells(m, grid));
  return new Set([...fromRegions, ...fromAreas].map((s) => squareKey(s.col, s.row, grid)));
}

export interface MoveCost {
  feet: number;
  /** A square of difficult terrain was entered. */
  difficult: boolean;
}

/**
 * Movement a creature of `size` spends going straight from `a` to `b`: `gridDistanceFt` by `rule`, where a step
 * that ends with any square of its space on `difficult` costs double (PHB: each foot in difficult terrain costs
 * one extra). The start is left, not entered, so leaving difficult terrain entirely costs nothing extra.
 */
export function moveCostFt(
  a: Vec2,
  b: Vec2,
  size: CreatureSize,
  grid: Grid,
  rule: Settings['diagonalRule'],
  difficult: SquareSet,
): MoveCost {
  const space = footprintCells(a, size, grid);
  const { col: col0, row: row0 } = space[0]!;
  const end = footprintCells(b, size, grid)[0]!;
  const dx = end.col - col0;
  const dy = end.row - row0;
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  let squares = 0;
  let diagonals = 0;
  let slowed = false;
  let col = col0;
  let row = row0;
  for (let k = 1; k <= steps; k++) {
    // The longer axis advances every step, the shorter one as evenly as it can.
    const nextCol = col0 + Math.round((dx * k) / steps);
    const nextRow = row0 + Math.round((dy * k) / steps);
    diagonals += nextCol !== col && nextRow !== row ? 1 : 0;
    const second = nextCol !== col && nextRow !== row && diagonals % 2 === 0;
    const base = second && rule === '5-10-5' ? 2 : 1;
    const hard = space.some((s) => {
      const c = s.col + nextCol - col0;
      const r = s.row + nextRow - row0;
      return c >= 0 && r >= 0 && c < grid.squaresX && r < grid.squaresY && difficult.has(squareKey(c, r, grid));
    });
    squares += hard ? base * 2 : base;
    slowed = slowed || hard;
    col = nextCol;
    row = nextRow;
  }
  return { feet: squares * grid.feetPerSquare, difficult: slowed };
}

/** `30 ft`, with `· difficult terrain` when the way led through some. */
export function moveCostLabel(cost: MoveCost): string {
  return `${cost.feet} ft${cost.difficult ? ' · difficult terrain' : ''}`;
}
