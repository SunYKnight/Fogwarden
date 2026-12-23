import { describe, expect, it } from 'vitest';
import type { Opening, Wall } from '@/core/model';
import { wallCorners } from '@/core/geometry/wallOutline';
import { wallPieces } from '@/core/geometry/walls';
import { buildWallGeometry } from './wallGeometry';

const wall: Wall = {
  id: 'w1',
  points: [
    { x: 0, y: 0 },
    { x: 20, y: 0 },
    { x: 20, y: 10 },
  ],
  closed: false,
  heightFt: 10,
  thicknessFt: 1,
  baseFt: 2,
  material: 'stone',
  blocksSight: true,
  blocksMovement: true,
  blocksLight: true,
};

interface Vertex {
  position: [number, number, number];
  normal: [number, number, number];
  uv: [number, number];
  edge: [number, number];
}

function vertices(of: Wall, openings: Opening[] = []): Vertex[] {
  const pieces = wallPieces({ walls: [of], openings });
  const geometry = buildWallGeometry(of, wallCorners(of, [of]), pieces, new Set(), null);
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  const edge = geometry.getAttribute('wallEdge');
  return Array.from({ length: position.count }, (_, i) => ({
    position: [position.getX(i), position.getY(i), position.getZ(i)],
    normal: [normal.getX(i), normal.getY(i), normal.getZ(i)],
    uv: [uv.getX(i), uv.getY(i)],
    edge: [edge.getX(i), edge.getY(i)],
  }));
}

describe('buildWallGeometry', () => {
  it('lays side texture coordinates in feet along the run and up, unstretched at the mitered corner', () => {
    // Left of the first segment (east) is north: normal -z.
    const north = vertices(wall).filter((v) => v.normal[2] < -0.9);
    expect(north.length).toBeGreaterThan(0);
    for (const v of north) {
      expect(v.uv[0]).toBeCloseTo(v.position[0], 5);
      expect(v.uv[1]).toBeCloseTo(v.position[1], 5);
    }
    // The outer face runs half a thickness past the corner vertex.
    expect(Math.max(...north.map((v) => v.uv[0]))).toBeCloseTo(20.5, 5);
    // The second segment continues the count: 20 ft of wall lie before it.
    const east = vertices(wall).filter((v) => v.normal[0] > 0.9);
    expect(Math.min(...east.map((v) => v.uv[0]))).toBeCloseTo(19.5, 5);
    expect(Math.max(...east.map((v) => v.uv[0]))).toBeCloseTo(30, 5);
  });

  it('mirrors the far side, so pictures read the same from both sides', () => {
    const south = vertices(wall).filter((v) => v.normal[2] > 0.9 && v.position[0] < 19);
    expect(south.length).toBeGreaterThan(0);
    for (const v of south) {
      expect(v.uv[0]).toBeCloseTo(-v.position[0], 5);
    }
  });

  it('measures sides from the wall top and foot and leaves flat faces unshaded', () => {
    const all = vertices(wall);
    for (const v of all.filter((v) => Math.abs(v.normal[1]) < 0.1)) {
      expect(v.edge[0]).toBeCloseTo(12 - v.position[1], 5);
      expect(v.edge[1]).toBeCloseTo(v.position[1] - 2, 5);
    }
    const tops = all.filter((v) => v.normal[1] > 0.9);
    expect(tops.length).toBeGreaterThan(0);
    expect(tops.every((v) => v.edge[0] > 100 && v.edge[1] > 100)).toBe(true);
  });

  it('keeps sill and lintel inside a wall lowered below its openings', () => {
    const window: Opening = {
      id: 'o1',
      wallId: 'w1',
      segment: 0,
      t: 0.5,
      widthFt: 4,
      heightFt: 3,
      sillFt: 4,
      kind: 'window',
      state: 'closed',
      secret: false,
    };
    const lowered = vertices({ ...wall, heightFt: 3 }, [window]);
    expect(Math.max(...lowered.map((v) => v.position[1]))).toBeCloseTo(5, 5);
  });
});
