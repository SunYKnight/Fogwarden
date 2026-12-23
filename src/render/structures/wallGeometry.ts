import { BufferGeometry, Float32BufferAttribute, Vector3 } from 'three';
import type { Vec2, Wall } from '@/core/model';
import { wallSection, type WallCorner } from '@/core/geometry/wallOutline';
import { distance2, lerp2, wallBaseAt, wallSegmentEnds, type WallPiece } from '@/core/geometry/walls';
import type { HeightField } from '@/core/terrain/heightfield';

// Terrain-following walls reach below ground so slopes show no gap.
const TERRAIN_SINK_FT = 0.5;
// `wallEdge` of flat faces: far from top and foot, so nothing shades them.
const NO_EDGE_FT = 1000;

interface Section extends WallCorner {
  bottom: number;
  top: number;
  /** Height of the wall's foot and top edge here; openings cut bands between them. */
  footFt: number;
  crownFt: number;
}

/** One segment of the wall run: its start, direction and the feet of wall before it. */
interface Run {
  origin: Vec2;
  dir: Vec2;
  startFt: number;
}

/** Feet along the run and to its left of a point on the map plane. */
function runCoords(run: Run, p: Vec2): { along: number; across: number } {
  const dx = p.x - run.origin.x;
  const dy = p.y - run.origin.y;
  return {
    along: run.startFt + dx * run.dir.x + dy * run.dir.y,
    across: dx * run.dir.y - dy * run.dir.x,
  };
}

interface Corner {
  position: Vector3;
  /** Feet: along the run and up on sides, along and across on tops, across and up on ends. */
  uv: [number, number];
  /** Feet below the wall's top edge and above its foot. */
  edge: [number, number];
}

interface Buffers {
  positions: number[];
  uvs: number[];
  edges: number[];
}

function addQuad(out: Buffers, quad: [Corner, Corner, Corner, Corner], center: Vector3): void {
  const [a, b, c, d] = quad;
  const ab = new Vector3().subVectors(b.position, a.position);
  const normal = ab.cross(new Vector3().subVectors(c.position, a.position));
  const mid = new Vector3()
    .add(a.position)
    .add(b.position)
    .add(c.position)
    .add(d.position)
    .multiplyScalar(0.25)
    .sub(center);
  const order = normal.dot(mid) >= 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c];
  for (const corner of order) {
    out.positions.push(corner.position.x, corner.position.y, corner.position.z);
    out.uvs.push(...corner.uv);
    out.edges.push(...corner.edge);
  }
}

type Face = 'left' | 'right' | 'flat' | 'end';

/** Prism between two wall sections; the bottom is left open because terrain or floor covers it. */
function addPrism(out: Buffers, run: Run, s: Section, e: Section): void {
  const corner = (section: Section, p: Vec2, h: number, face: Face): Corner => {
    const { along, across } = runCoords(run, p);
    // The right side is seen from the other direction: mirrored it reads
    // like the left, e.g. for lettering on the DM's own pictures.
    const uvs: Record<Face, [number, number]> = {
      left: [along, h],
      right: [-along, h],
      flat: [along, across],
      end: [across, h],
    };
    return {
      position: new Vector3(p.x, h, p.y),
      uv: uvs[face],
      edge: face === 'flat' ? [NO_EDGE_FT, NO_EDGE_FT] : [section.crownFt - h, h - section.footFt],
    };
  };
  const center = new Vector3(
    (s.left.x + s.right.x + e.left.x + e.right.x) / 4,
    (s.bottom + s.top + e.bottom + e.top) / 4,
    (s.left.y + s.right.y + e.left.y + e.right.y) / 4,
  );
  const side = (face: 'left' | 'right'): [Corner, Corner, Corner, Corner] => [
    corner(s, s[face], s.bottom, face),
    corner(e, e[face], e.bottom, face),
    corner(e, e[face], e.top, face),
    corner(s, s[face], s.top, face),
  ];
  const end = (section: Section): [Corner, Corner, Corner, Corner] => [
    corner(section, section.left, section.bottom, 'end'),
    corner(section, section.right, section.bottom, 'end'),
    corner(section, section.right, section.top, 'end'),
    corner(section, section.left, section.top, 'end'),
  ];
  addQuad(out, side('left'), center);
  addQuad(out, side('right'), center);
  addQuad(
    out,
    [
      corner(s, s.left, s.top, 'flat'),
      corner(e, e.left, e.top, 'flat'),
      corner(e, e.right, e.top, 'flat'),
      corner(s, s.right, s.top, 'flat'),
    ],
    center,
  );
  addQuad(out, end(s), center);
  addQuad(out, end(e), center);
}

/**
 * Solid body of one wall: full-height prisms for wall pieces and sill/lintel prisms around
 * openings. Openings listed in `solidOpenings` are filled like wall (secret doors for players).
 * `uv` is in feet, so side pictures tile along the wall's run without stretching at mitered corners;
 * `wallEdge` holds each vertex's feet below the wall top and above its foot.
 */
export function buildWallGeometry(
  wall: Wall,
  corners: WallCorner[],
  pieces: WallPiece[],
  solidOpenings: Set<string>,
  terrain: HeightField | null,
): BufferGeometry {
  const out: Buffers = { positions: [], uvs: [], edges: [] };
  const sink = wall.baseFt === null ? TERRAIN_SINK_FT : 0;
  const ends = wallSegmentEnds(wall);
  let startFt = 0;
  const runs = ends.map(([a, b]): Run => {
    const length = distance2(a, b);
    const run = {
      origin: a,
      dir: length === 0 ? { x: 1, y: 0 } : { x: (b.x - a.x) / length, y: (b.y - a.y) / length },
      startFt,
    };
    startFt += length;
    return run;
  });
  for (const piece of pieces) {
    const opening = piece.opening && !solidOpenings.has(piece.opening.id) ? piece.opening : null;
    const start = wallSection(wall, corners, piece.segment, piece.t0);
    const end = wallSection(wall, corners, piece.segment, piece.t1);
    const startBase = wallBaseAt(wall, lerp2(piece.a, piece.b, piece.t0), terrain);
    const endBase = wallBaseAt(wall, lerp2(piece.a, piece.b, piece.t1), terrain);
    const bands: [number, number][] = opening
      ? [
          [opening.sillFt > 0 ? -sink : 0, Math.min(opening.sillFt, wall.heightFt)],
          [opening.sillFt + opening.heightFt, wall.heightFt],
        ]
      : [[-sink, wall.heightFt]];
    const section = (at: WallCorner, base: number, low: number, high: number): Section => ({
      ...at,
      bottom: base + low,
      top: base + high,
      footFt: base,
      crownFt: base + wall.heightFt,
    });
    for (const [low, high] of bands.filter(([low, high]) => high > low)) {
      addPrism(out, runs[piece.segment]!, section(start, startBase, low, high), section(end, endBase, low, high));
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(out.positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(out.uvs, 2));
  geometry.setAttribute('wallEdge', new Float32BufferAttribute(out.edges, 2));
  geometry.computeVertexNormals();
  return geometry;
}
