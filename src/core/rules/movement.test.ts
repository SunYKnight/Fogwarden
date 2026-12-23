import { describe, expect, it } from 'vitest';
import { createMap, type AreaMarker, type Region } from '../model';
import { gridDistanceFt } from './distance';
import { difficultSquares, moveCostFt, moveCostLabel, NO_SQUARES, squareKey } from './movement';

const map = createMap({ name: 'g', image: null, squaresX: 20, squaresY: 20, pxPerSquare: 50 });
const { grid } = map;
const at = (col: number, row: number) => ({ x: col * 5 + 2.5, y: row * 5 + 2.5 });

function region(kind: Region['kind'], x0: number, y0: number, x1: number, y1: number): Region {
  return {
    id: `${kind}-${x0}`,
    name: kind,
    polygon: [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ],
    kind,
    light: null,
    color: '#000000',
    hiddenFromPlayers: false,
    notes: '',
    sound: null,
  };
}

function spikeGrowth(col: number, row: number, difficultTerrain = true): AreaMarker {
  return {
    id: 'spikes',
    templateId: null,
    label: 'Spike Growth',
    shape: 'cube',
    sizeFt: 10,
    widthFt: 5,
    heightFt: 5,
    origin: { x: col * 5, y: row * 5 + 5, elevationFt: 0 },
    directionDeg: 0,
    color: '#557733',
    opacity: 0.4,
    visibleToPlayers: true,
    effect: { sight: 'clear', light: null, difficultTerrain, note: '' },
  };
}

describe('movement cost', () => {
  it('equals the grid distance on open ground, for both diagonal rules', () => {
    const ends = [at(7, 3), at(3, 9), at(0, 0), at(9, 2), at(4, 4), at(1, 8)];
    for (const rule of ['5-5-5', '5-10-5'] as const) {
      for (const to of ends) {
        const cost = moveCostFt(at(4, 4), to, 'medium', grid, rule, NO_SQUARES);
        expect(cost).toEqual({ feet: gridDistanceFt(at(4, 4), to, grid, rule), difficult: false });
      }
    }
  });

  it('counts squares of a difficult region double', () => {
    // Columns 2 and 3 of row 0 are rubble.
    const rubble = difficultSquares({ grid, regions: [region('difficult', 10, 0, 20, 5)] }, []);
    expect([...rubble].sort()).toEqual([squareKey(2, 0, grid), squareKey(3, 0, grid)]);
    expect(moveCostFt(at(0, 0), at(5, 0), 'medium', grid, '5-5-5', rubble)).toEqual({ feet: 35, difficult: true });
    expect(moveCostFt(at(0, 1), at(5, 1), 'medium', grid, '5-5-5', rubble)).toEqual({ feet: 25, difficult: false });
  });

  it('charges entering difficult terrain, not leaving it', () => {
    const rubble = difficultSquares({ grid, regions: [region('difficult', 10, 0, 20, 5)] }, []);
    expect(moveCostFt(at(3, 0), at(4, 0), 'medium', grid, '5-5-5', rubble).feet).toBe(5);
    expect(moveCostFt(at(4, 0), at(3, 0), 'medium', grid, '5-5-5', rubble).feet).toBe(10);
  });

  it('counts placed areas with difficult terrain and ignores the others', () => {
    // 10 ft cube starting at x = 10: columns 2 and 3 of rows 0 and 1.
    const spikes = difficultSquares({ grid, regions: [] }, [spikeGrowth(2, 0)]);
    expect(spikes.size).toBe(4);
    expect(moveCostFt(at(0, 0), at(5, 0), 'medium', grid, '5-5-5', spikes).feet).toBe(35);
    const pool = { grid, regions: [region('water', 0, 0, 20, 20)] };
    expect(difficultSquares(pool, [spikeGrowth(2, 0, false)]).size).toBe(0);
  });

  it('doubles a second diagonal that enters difficult terrain under the 5-10-5 rule', () => {
    const hard = new Set([squareKey(2, 2, grid)]);
    // Diagonals to (1,1) and (2,2): 1 + 2 squares, the second doubled.
    expect(moveCostFt(at(0, 0), at(2, 2), 'medium', grid, '5-10-5', hard).feet).toBe(25);
    expect(moveCostFt(at(0, 0), at(2, 2), 'medium', grid, '5-5-5', hard).feet).toBe(15);
  });

  it('checks every square a large creature covers', () => {
    // A 2x2 footprint on rows 1 and 2, from columns 1-2 to 7-8.
    const from = { x: 10, y: 10 };
    const to = { x: 40, y: 10 };
    for (const row of [1, 2]) {
      const rubble = new Set(Array.from({ length: 20 }, (_, col) => squareKey(col, row, grid)));
      expect(moveCostFt(from, to, 'large', grid, '5-5-5', rubble)).toEqual({ feet: 60, difficult: true });
    }
    const beside = new Set(Array.from({ length: 20 }, (_, col) => squareKey(col, 3, grid)));
    expect(moveCostFt(from, to, 'large', grid, '5-5-5', beside)).toEqual({ feet: 30, difficult: false });
  });

  it('labels a move through difficult terrain', () => {
    expect(moveCostLabel({ feet: 30, difficult: false })).toBe('30 ft');
    expect(moveCostLabel({ feet: 30, difficult: true })).toBe('30 ft · difficult terrain');
  });
});
