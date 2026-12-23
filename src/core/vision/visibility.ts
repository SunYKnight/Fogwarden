import { pointInPolygon, wallSegments } from '../geometry/walls';
import type { LightLevel, Vec2 } from '../model/common';
import type { CreatureSize } from '../model/creature';
import type { Combatant } from '../model/encounter';
import type { BattleMap, Grid, OpeningState } from '../model/map';
import type { AreaMarker } from '../model/marker';
import { areaCells, areaHeightFt, type PlacedArea } from '../rules/templates';
import type { HeightField } from '../terrain/heightfield';
import { cellRange, FOG_VISIBLE, fogCellAt, fogSize, type FogSize } from './fog';
import { RayGrid, type Blocker, type Bounds } from './rayGrid';

/** Eye height above the token's elevation by creature size. */
const EYE_HEIGHT_FT: Record<CreatureSize, number> = {
  tiny: 1,
  small: 2.5,
  medium: 5,
  large: 8,
  huge: 12,
  gargantuan: 18,
};

export type VisionMap = Pick<
  BattleMap,
  'grid' | 'walls' | 'openings' | 'rooms' | 'regions' | 'lights' | 'ambientLight'
>;
export type VisionCombatant = Pick<Combatant, 'id' | 'position' | 'size' | 'senses' | 'visionSource' | 'light'>;

/** A placed area that changes sight or light, as an encounter marker with such an effect gives it. */
export type VisionArea = PlacedArea & {
  /** Fog or smoke: nobody sees into, out of or through it. */
  obscured: boolean;
  /** Light level inside, set over the map's own; null leaves it. */
  light: LightLevel | null;
};

export interface VisionState {
  openingStates: Record<string, OpeningState>;
  combatants: VisionCombatant[];
  cellsPerSquare: number;
  /** Fixed lights lit or put out during play, by light id; a light without entry is as the map has it. */
  lightStates?: Record<string, boolean>;
  /** Placed areas with a sight or light effect; absent for none. */
  areas?: VisionArea[];
}

const DARK = 0;
const DIM = 1;
const BRIGHT = 2;
const MAGICAL_DARK = 3;
const LEVEL: Record<LightLevel, number> = {
  darkness: DARK,
  dim: DIM,
  bright: BRIGHT,
  'magical-darkness': MAGICAL_DARK,
};

// Rays aim a bit above the floor so the cell's own ground never hides it.
const TARGET_LIFT_FT = 0.5;
// Tremorsense needs contact with the ground.
const ON_GROUND_FT = 1;
// Fastest of 5..30 ft measured on 100x100 squares with 300 walls.
const BUCKET_FT = 20;

interface ResolvedLight {
  x: number;
  y: number;
  h: number;
  brightFt: number;
  dimFt: number;
}

type BlockFlag = 'blocksSight' | 'blocksLight';

/**
 * Wall spans that stop sight or light. An opening only spans sill..sill+height of its wall, so the wall
 * parts below the sill and above the opening are added from the wall's own flags.
 */
function visionBlockers(
  map: Pick<BattleMap, 'walls' | 'openings'>,
  terrain: HeightField,
  openingStates: Record<string, OpeningState>,
  flag: BlockFlag,
): Blocker[] {
  const walls = new Map(map.walls.map((w) => [w.id, w]));
  const openings = new Map(map.openings.map((o) => [o.id, o]));
  const result: Blocker[] = [];
  for (const segment of wallSegments(map, terrain, { openingStates, secretAsWall: true })) {
    const wall = walls.get(segment.wallId)!;
    const opening = segment.openingId === null ? undefined : openings.get(segment.openingId);
    const { a, b, bottomFt, topFt } = segment;
    if (segment[flag]) {
      result.push({ a, b, bottomFt, topFt });
    }
    if (opening && wall[flag]) {
      const base: [number, number] = [bottomFt[0] - opening.sillFt, bottomFt[1] - opening.sillFt];
      const wallTop: [number, number] = [base[0] + wall.heightFt, base[1] + wall.heightFt];
      if (opening.sillFt > 0) {
        result.push({ a, b, bottomFt: base, topFt: bottomFt });
      }
      if (opening.sillFt + opening.heightFt < wall.heightFt) {
        result.push({ a, b, bottomFt: topFt, topFt: wallTop });
      }
    }
  }
  return result;
}

/** Floor height under a point: the last elevated room floor, as in `groundHeights`, else the terrain. */
function groundAt(map: VisionMap, terrain: HeightField, p: Vec2): number {
  const room = map.rooms.findLast((r) => r.floorFt !== null && pointInPolygon(p, r.polygon));
  return room?.floorFt ?? terrain.sample(p.x, p.y);
}

function polygonCells(polygon: Vec2[], size: FogSize, visit: (index: number) => void): void {
  const xs = polygon.map((p) => p.x);
  const ys = polygon.map((p) => p.y);
  const range = cellRange(size, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
  for (let row = range.row0; row <= range.row1; row++) {
    for (let col = range.col0; col <= range.col1; col++) {
      if (pointInPolygon({ x: (col + 0.5) * size.cellFt, y: (row + 0.5) * size.cellFt }, polygon)) {
        visit(row * size.cellsX + col);
      }
    }
  }
}

/** Floor height per cell centre: elevated room floors over the terrain. */
function groundHeights(map: VisionMap, terrain: HeightField, size: FogSize): Float32Array {
  const ground = new Float32Array(size.cellsX * size.cellsY);
  for (let i = 0; i < ground.length; i++) {
    ground[i] = terrain.sample(
      ((i % size.cellsX) + 0.5) * size.cellFt,
      (Math.floor(i / size.cellsX) + 0.5) * size.cellFt,
    );
  }
  for (const room of map.rooms) {
    const floor = room.floorFt;
    if (floor !== null) {
      polygonCells(room.polygon, size, (i) => (ground[i] = floor));
    }
  }
  return ground;
}

/** Fog cells of the grid squares a placed area covers: the squares that count as inside it. */
function areaFogCells(area: PlacedArea, grid: Grid, size: FogSize, visit: (index: number) => void): void {
  const perSquare = Math.round(grid.feetPerSquare / size.cellFt);
  for (const { col, row } of areaCells(area, grid)) {
    for (let i = 0; i < perSquare * perSquare; i++) {
      visit((row * perSquare + Math.floor(i / perSquare)) * size.cellsX + col * perSquare + (i % perSquare));
    }
  }
}

// Fog banks of the map have no height of their own and no floor to look under.
const VEIL_TOP_FT = 1e6;
const VEIL_BOTTOM_FT = -1e6;

/** Obscured cells (1, else 0) and the rims of the fog and smoke that cover them. */
interface Veil {
  cells: Uint8Array;
  rims: Blocker[];
}

/**
 * Fog and smoke of the map's `obscured` regions and of placed areas, null without any. A sight ray that
 * crosses a rim enters or leaves a cloud, so the rims block looking into, out of and through it; a ray that
 * stays inside ends on an obscured cell. A placed area reaches up to its height, so a flyer looks over it.
 */
function veil(map: VisionMap, areas: VisionArea[], size: FogSize): Veil | null {
  const cells = new Uint8Array(size.cellsX * size.cellsY);
  const rims: Blocker[] = [];
  const rim = (a: Vec2, b: Vec2, topFt: number) =>
    rims.push({ a, b, bottomFt: [VEIL_BOTTOM_FT, VEIL_BOTTOM_FT], topFt: [topFt, topFt] });
  for (const region of map.regions.filter((r) => r.kind === 'obscured')) {
    polygonCells(region.polygon, size, (i) => (cells[i] = 1));
    region.polygon.forEach((a, i) => rim(a, region.polygon[(i + 1) % region.polygon.length]!, VEIL_TOP_FT));
  }
  const fps = map.grid.feetPerSquare;
  for (const area of areas.filter((a) => a.obscured)) {
    const squares = areaCells(area, map.grid);
    const inside = new Set(squares.map((s) => s.row * map.grid.squaresX + s.col));
    const covers = (col: number, row: number) =>
      col >= 0 && col < map.grid.squaresX && inside.has(row * map.grid.squaresX + col);
    const topFt = area.origin.elevationFt + areaHeightFt(area);
    areaFogCells(area, map.grid, size, (i) => (cells[i] = 1));
    for (const { col, row } of squares) {
      const x0 = col * fps;
      const y0 = row * fps;
      if (!covers(col, row - 1)) rim({ x: x0, y: y0 }, { x: x0 + fps, y: y0 }, topFt);
      if (!covers(col, row + 1)) rim({ x: x0, y: y0 + fps }, { x: x0 + fps, y: y0 + fps }, topFt);
      if (!covers(col - 1, row)) rim({ x: x0, y: y0 }, { x: x0, y: y0 + fps }, topFt);
      if (!covers(col + 1, row)) rim({ x: x0 + fps, y: y0 }, { x: x0 + fps, y: y0 + fps }, topFt);
    }
  }
  return rims.length > 0 ? { cells, rims } : null;
}

/**
 * Lit lights at their current place plus lights combatants carry; lights carried by an unplaced or absent
 * combatant are skipped. `lightStates` holds the lights switched during play.
 */
function resolveLights(
  map: VisionMap,
  combatants: VisionCombatant[],
  lightStates: Record<string, boolean>,
): ResolvedLight[] {
  const fixed = map.lights.flatMap((light) => {
    const carrier = light.attachedTo === null ? null : combatants.find((c) => c.id === light.attachedTo);
    const position = carrier ? carrier.position : light.attachedTo === null ? light.position : null;
    const lift = carrier ? EYE_HEIGHT_FT[carrier.size] : 0;
    return (lightStates[light.id] ?? light.enabled) && position
      ? [{ x: position.x, y: position.y, h: position.elevationFt + lift, brightFt: light.brightFt, dimFt: light.dimFt }]
      : [];
  });
  const carried = combatants.flatMap(({ light, position, size }): ResolvedLight[] =>
    light && position
      ? [
          {
            x: position.x,
            y: position.y,
            h: position.elevationFt + EYE_HEIGHT_FT[size],
            brightFt: light.brightFt,
            dimFt: light.dimFt,
          },
        ]
      : [],
  );
  return [...fixed, ...carried];
}

/**
 * Light level per cell. Light regions replace the ambient level (a dark cellar under daylight), a placed
 * area's light replaces both, magical darkness wins over everything, and lights raise the level where their
 * light reaches unblocked. A light inside magical darkness shines nowhere.
 */
function lightLevels(
  map: VisionMap,
  areas: VisionArea[],
  size: FogSize,
  ground: Float32Array,
  lights: ResolvedLight[],
  rays: RayGrid,
): Uint8Array {
  const covering = new Int8Array(ground.length).fill(-1);
  for (const region of map.regions) {
    const level = region.kind === 'light' && region.light !== null ? LEVEL[region.light] : -1;
    if (level >= 0) {
      polygonCells(region.polygon, size, (i) => {
        covering[i] =
          covering[i] === MAGICAL_DARK || level === MAGICAL_DARK ? MAGICAL_DARK : Math.max(covering[i]!, level);
      });
    }
  }
  for (const area of areas) {
    const level = area.light === null ? -1 : LEVEL[area.light];
    if (level >= 0) {
      areaFogCells(area, map.grid, size, (i) => {
        covering[i] = covering[i] === MAGICAL_DARK ? MAGICAL_DARK : level;
      });
    }
  }
  const levels = new Uint8Array(ground.length);
  for (let i = 0; i < levels.length; i++) {
    levels[i] = covering[i]! >= 0 ? covering[i]! : LEVEL[map.ambientLight];
  }
  const shining = lights.filter((l) => {
    const cell = fogCellAt(l, size);
    // A light without reach brightens nothing, not even its own cell.
    return l.brightFt + l.dimFt > 0 && (cell < 0 || levels[cell] !== MAGICAL_DARK);
  });
  for (const light of shining) {
    const reach = light.brightFt + light.dimFt;
    const { col0, col1, row0, row1 } = cellRange(
      size,
      light.x - reach,
      light.y - reach,
      light.x + reach,
      light.y + reach,
    );
    for (let row = row0; row <= row1; row++) {
      for (let col = col0; col <= col1; col++) {
        const i = row * size.cellsX + col;
        const cx = (col + 0.5) * size.cellFt;
        const cy = (row + 0.5) * size.cellFt;
        const d = Math.sqrt((cx - light.x) * (cx - light.x) + (cy - light.y) * (cy - light.y));
        const level = d <= light.brightFt ? BRIGHT : DIM;
        const raises = d <= reach && levels[i] !== MAGICAL_DARK && level > levels[i]!;
        if (raises && !rays.blocked(light.x, light.y, light.h, cx, cy, ground[i]! + TARGET_LIFT_FT)) {
          levels[i] = level;
        }
      }
    }
  }
  return levels;
}

function bounds(map: VisionMap, blockers: Blocker[], points: Vec2[]): Bounds {
  const xs = [0, map.grid.squaresX * map.grid.feetPerSquare, ...points.map((p) => p.x)];
  const ys = [0, map.grid.squaresY * map.grid.feetPerSquare, ...points.map((p) => p.y)];
  for (const b of blockers) {
    xs.push(b.a.x, b.b.x);
    ys.push(b.a.y, b.b.y);
  }
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/** The placed areas that change what anyone sees, hidden from the players or not. */
export function visionAreas(markers: readonly AreaMarker[]): VisionArea[] {
  return markers.flatMap(({ effect, shape, sizeFt, widthFt, heightFt, origin, directionDeg }) =>
    effect && (effect.sight === 'obscured' || effect.light !== null)
      ? [
          {
            shape,
            sizeFt,
            widthFt,
            heightFt,
            origin,
            directionDeg,
            obscured: effect.sight === 'obscured',
            light: effect.light,
          },
        ]
      : [],
  );
}

/**
 * Cells each vision source sees now (FOG_VISIBLE, else 0) by combatant id, row-major from the north-west
 * corner at `cellsPerSquare` cells per grid square. A cell is seen when the ray from the source's eye to the
 * cell passes walls, terrain and fog and the source can perceive the cell's light level at that distance.
 * Light is shared: a torch carried by one source lights cells for every source that has line of sight to them.
 */
export function computeVisibility(
  map: VisionMap,
  terrain: HeightField,
  state: VisionState,
): Map<string, Uint8Array<ArrayBuffer>> {
  const size = fogSize(map.grid, state.cellsPerSquare);
  const count = size.cellsX * size.cellsY;
  const areas = state.areas ?? [];
  const ground = groundHeights(map, terrain, size);
  const lights = resolveLights(map, state.combatants, state.lightStates ?? {});
  const sources = state.combatants.filter((c) => c.visionSource && c.position);
  const sightBlockers = visionBlockers(map, terrain, state.openingStates, 'blocksSight');
  const lightBlockers = visionBlockers(map, terrain, state.openingStates, 'blocksLight');
  const points = [...lights, ...sources.map((c) => c.position!)];
  const sight = new RayGrid(bounds(map, sightBlockers, points), BUCKET_FT, terrain, sightBlockers);
  const light = new RayGrid(bounds(map, lightBlockers, points), BUCKET_FT, terrain, lightBlockers);
  const fog = veil(map, areas, size);
  const eyeBlockers = fog ? [...sightBlockers, ...fog.rims] : sightBlockers;
  // Eyes stop at fog too; without any they share the walls-only grid.
  const eyes = fog ? new RayGrid(bounds(map, eyeBlockers, points), BUCKET_FT, terrain, eyeBlockers) : sight;
  const levels = lightLevels(map, areas, size, ground, lights, light);
  const bySource = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const source of sources) {
    const visible = new Uint8Array(count);
    const { x, y, elevationFt } = source.position!;
    const eye = elevationFt + EYE_HEIGHT_FT[source.size];
    // A missing or 0 ft sense must not cover the viewer's own cell.
    const darkvision = source.senses.darkvision || -1;
    const blindsight = source.senses.blindsight || -1;
    const truesight = source.senses.truesight || -1;
    const onGround = elevationFt - groundAt(map, terrain, { x, y }) <= ON_GROUND_FT;
    const tremorsense = onGround ? source.senses.tremorsense || -1 : -1;
    for (let i = 0; i < count; i++) {
      const cx = ((i % size.cellsX) + 0.5) * size.cellFt;
      const cy = (Math.floor(i / size.cellsX) + 0.5) * size.cellFt;
      const d = Math.sqrt((cx - x) * (cx - x) + (cy - y) * (cy - y));
      const level = levels[i];
      // Blindsight and tremorsense need no eyes: fog and darkness don't stop them.
      const sensed = blindsight >= d || tremorsense >= d;
      const lit =
        level === BRIGHT ||
        level === DIM ||
        (level === DARK && (darkvision >= d || truesight >= d)) ||
        (level === MAGICAL_DARK && truesight >= d);
      const rays = sensed ? sight : lit && fog?.cells[i] !== 1 ? eyes : null;
      if (rays !== null && !rays.blocked(x, y, eye, cx, cy, ground[i]! + TARGET_LIFT_FT)) {
        visible[i] = FOG_VISIBLE;
      }
    }
    bySource.set(source.id, visible);
  }
  return bySource;
}
