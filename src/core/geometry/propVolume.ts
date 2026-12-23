import type { Vec2 } from '../model/common';
import type { Prop } from '../model/map';

/** Convex space a prop fills: the outline of its turned box seen from above, between two heights. */
export interface PropVolume {
  /** Outline edges as `[nx, ny, limit]` triples; a point is inside where `nx * x + ny * y <= limit` for all. */
  edges: Float64Array;
  corners: Vec2[];
  bottomFt: number;
  topFt: number;
}

/** Stretch of a line inside an outline, as parameters of the line (0 = start, 1 = end). */
export interface Span {
  from: number;
  to: number;
}

const DEG = Math.PI / 180;
// Flat models (banners, screens) still need two sides to be crossed.
const MIN_HALF_FT = 0.05;

/** Convex hull with a consistent turn (monotone chain). */
function convexHull(points: Vec2[]): Vec2[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const chain = (ordered: Vec2[]): Vec2[] => {
    const hull: Vec2[] = [];
    for (const p of ordered) {
      const turnsOut = () => {
        const [a, b] = [hull.at(-2)!, hull.at(-1)!];
        return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 1e-9;
      };
      while (hull.length >= 2 && !turnsOut()) {
        hull.pop();
      }
      hull.push(p);
    }
    return hull.slice(0, -1);
  };
  return [...chain(sorted), ...chain(sorted.reverse())];
}

/** The space `prop` fills, null while its model has not been measured (`Prop.bounds`). */
export function propVolume(prop: Pick<Prop, 'bounds' | 'position' | 'rotationDeg' | 'scale'>): PropVolume | null {
  const { bounds, position, rotationDeg, scale } = prop;
  let volume: PropVolume | null = null;
  if (bounds) {
    const [sx, sy, sz] = rotationDeg.map((d) => Math.sin(d * DEG)) as [number, number, number];
    const [cx, cy, cz] = rotationDeg.map((d) => Math.cos(d * DEG)) as [number, number, number];
    const middle = bounds.min.map((low, i) => ((low + bounds.max[i]!) / 2) * scale[i]!);
    const half = bounds.min.map((low, i) =>
      Math.max(MIN_HALF_FT, (Math.abs(bounds.max[i]! - low) / 2) * Math.abs(scale[i]!)),
    );
    const points = Array.from({ length: 8 }, (_, k) => {
      const [x, y, z] = [0, 1, 2].map((i) => middle[i]! + ((k >> i) & 1 ? half[i]! : -half[i]!)) as [
        number,
        number,
        number,
      ];
      // The scene turns props by three.js' XYZ Euler order: Z first, X last.
      const [x1, y1] = [x * cz - y * sz, x * sz + y * cz];
      const [x2, z1] = [x1 * cy + z * sy, z * cy - x1 * sy];
      const [y2, z2] = [y1 * cx - z1 * sx, y1 * sx + z1 * cx];
      return { x: x2 + position[0], h: y2 + position[1], y: z2 + position[2] };
    });
    const corners = convexHull(points.map(({ x, y }) => ({ x, y })));
    const edges = new Float64Array(corners.length * 3);
    corners.forEach((a, i) => {
      const b = corners[(i + 1) % corners.length]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const nx = (b.y - a.y) / length;
      const ny = (a.x - b.x) / length;
      edges.set([nx, ny, nx * a.x + ny * a.y], i * 3);
    });
    const heights = points.map((p) => p.h);
    volume = { edges, corners, bottomFt: Math.min(...heights), topFt: Math.max(...heights) };
  }
  return volume;
}

/**
 * Whether the endless line through (px, py) along (dx, dy) crosses the outline; `span` then gets the stretch
 * inside. Writes into `span` because sight tests run this per ray.
 */
export function crossesVolume(
  edges: Float64Array,
  px: number,
  py: number,
  dx: number,
  dy: number,
  span: Span,
): boolean {
  let outside = false;
  span.from = -Infinity;
  span.to = Infinity;
  for (let i = 0; i < edges.length; i += 3) {
    const along = edges[i]! * dx + edges[i + 1]! * dy;
    const room = edges[i + 2]! - (edges[i]! * px + edges[i + 1]! * py);
    if (along === 0) {
      outside = outside || room < 0;
    } else if (along > 0) {
      span.to = Math.min(span.to, room / along);
    } else {
      span.from = Math.max(span.from, room / along);
    }
  }
  return !outside && span.from <= span.to;
}

/** Whether `p` lies on or inside the volume's outline seen from above. */
export function insideVolume(volume: PropVolume, p: Vec2): boolean {
  const { edges } = volume;
  let inside = true;
  for (let i = 0; i < edges.length; i += 3) {
    // Rounded transforms must not push a token off the edge it stands on.
    inside = inside && edges[i]! * p.x + edges[i + 1]! * p.y <= edges[i + 2]! + 0.01;
  }
  return inside;
}
