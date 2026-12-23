import { groundAt, heightAboveGround } from '../geometry/ground';
import { crossesVolume, propVolume, type Span } from '../geometry/propVolume';
import { distance2, lerp2, wallSegments, type WallSegment } from '../geometry/walls';
import type { MapPoint, Vec2 } from '../model/common';
import type { CreatureSize } from '../model/creature';
import type { BattleMap, Opening, OpeningKind, OpeningState } from '../model/map';
import type { HeightField } from '../terrain/heightfield';
import { footprintSquares } from './space';

// A creature of any size gets under what leaves this much room.
const HEADROOM_FT = 5;
// Rugs and floor tiles are props too, and new props block by default.
const STEP_FT = 1;
const TOUCH_FT = 0.01;
// A token standing on a wall line or prop edge may leave it.
const MIN_T = 1e-9;

const CLOSED: Record<OpeningKind, string> = {
  door: 'a closed door',
  window: 'a window',
  portcullis: 'a closed portcullis',
  'arrow-slit': 'an arrow slit',
};

interface Obstacle {
  /** Where on the way it is met, 0 = start, 1 = end. */
  t: number;
  what: string;
}

/** Parameter of `a`→`b` where it meets the segment `c`→`d`, null when they do not meet or run parallel. */
function meets(a: Vec2, b: Vec2, c: Vec2, d: Vec2): number | null {
  const [dx, dy, sx, sy] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
  const denom = dx * sy - dy * sx;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denom;
  const u = ((c.x - a.x) * dy - (c.y - a.y) * dx) / denom;
  return denom !== 0 && t > MIN_T && t <= 1 + MIN_T && u >= -MIN_T && u <= 1 + MIN_T ? t : null;
}

/** Whether `p` lies on the line of `passage`, at most `marginFt` beyond its ends. */
function besidePassage(p: Vec2, { a, b }: WallSegment, marginFt: number): boolean {
  const length = distance2(a, b);
  const along = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / length;
  const across = ((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / length;
  return Math.abs(across) <= TOUCH_FT && along >= -marginFt - TOUCH_FT && along <= length + marginFt + TOUCH_FT;
}

/**
 * What stops a creature of `size` going straight from `from` to `to`: the first wall, shut opening or prop that
 * blocks movement, in words for the player; null when the way is free. The way of the footprint's centre counts;
 * a creature wider than a square squeezes through an open door its centre passes at most half its extra width
 * beside. Flyers pass over what is lower than they are. A shut secret door is called a wall.
 */
export function moveObstacle(
  map: Pick<BattleMap, 'grid' | 'walls' | 'openings' | 'rooms' | 'props'>,
  terrain: HeightField,
  openingStates: Record<string, OpeningState>,
  from: MapPoint,
  to: MapPoint,
  size: CreatureSize,
): string | null {
  const above = [heightAboveGround(map, terrain, from), heightAboveGround(map, terrain, to)] as const;
  // Ground and floors change height on the way, so the whole climb counts.
  const inTheWay = (t: number, bottomFt: number, topFt: number) => {
    const feet = groundAt(map, terrain, lerp2(from, to, t)) + above[0] + (above[1] - above[0]) * t;
    const lowest = Math.min(from.elevationFt, to.elevationFt, feet);
    const highest = Math.max(from.elevationFt, to.elevationFt, feet);
    return lowest < topFt - TOUCH_FT && highest + HEADROOM_FT > bottomFt + TOUCH_FT;
  };
  const walls = new Map(map.walls.map((w) => [w.id, w]));
  const openings = new Map<string | null, Opening>(map.openings.map((o) => [o.id, o]));
  const segments = wallSegments(map, terrain, { openingStates, secretAsWall: true });
  const passages = segments.filter((s) => s.openingId !== null && !s.blocksMovement);
  const marginFt = ((footprintSquares(size, map.grid) - 1) * map.grid.feetPerSquare) / 2;
  const found: Obstacle[] = [];
  for (const segment of segments.filter((s) => s.blocksMovement)) {
    const t = meets(from, to, segment.a, segment.b);
    const opening = openings.get(segment.openingId);
    // A window's wall goes on below its sill and above it.
    const bottomFt = Math.min(...segment.bottomFt) - (opening?.sillFt ?? 0);
    const topFt = Math.max(...segment.topFt, bottomFt + walls.get(segment.wallId)!.heightFt);
    if (
      t !== null &&
      inTheWay(t, bottomFt, topFt) &&
      !passages.some((passage) => besidePassage(lerp2(from, to, t), passage, marginFt))
    ) {
      found.push({ t, what: opening && !opening.secret ? CLOSED[opening.kind] : 'a wall' });
    }
  }
  const span: Span = { from: 0, to: 0 };
  for (const prop of map.props.filter((p) => p.blocksMovement && !p.walkable)) {
    const volume = propVolume(prop);
    const crossed =
      volume !== null &&
      crossesVolume(volume.edges, from.x, from.y, to.x - from.x, to.y - from.y, span) &&
      // Inside from the start: whoever stands in a prop may walk out of it.
      span.from > MIN_T &&
      span.from < 1 &&
      span.to - span.from > MIN_T;
    if (crossed && inTheWay(span.from, volume.bottomFt, volume.topFt - STEP_FT)) {
      found.push({ t: span.from, what: 'an object' });
    }
  }
  return found.length === 0 ? null : found.reduce((first, o) => (o.t < first.t ? o : first)).what;
}
